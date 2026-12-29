import { LightningElement, api } from 'lwc';
import LightningAlert from 'lightning/alert';
import { loadScript } from 'lightning/platformResourceLoader';
import { ShowToastEvent } from 'lightning/platformShowToastEvent';
import getProjectTimesheet from '@salesforce/apex/ProjectTimesheetExportController.getProjectTimesheet';
import canExportProjectTimesheet from '@salesforce/customPermission/Export_Project_Timesheet';
import logoUrl from '@salesforce/resourceUrl/dbtLogo';
import jsPDF from '@salesforce/resourceUrl/jsPDF';
import jsPdfAutoTable from '@salesforce/resourceUrl/jsPdfAutotable';

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export default class CreateProjectTimesheet extends LightningElement {
    @api recordId;

    canExport = canExportProjectTimesheet;
    isGenerating = false;
    pdfLibrariesLoaded = false;
    downloadUrl;
    downloadFileName;
    previewUrl;
    period;
    pending = [];
    unlogged = [];

    handleDownload() {
        return this.generate(false);
    }

    handlePreview() {
        return this.generate(true);
    }

    async generate(preview) {
        if (this.isGenerating) {
            return;
        }

        const startInput = this.template.querySelector('.start-date');
        const endInput = this.template.querySelector('.end-date');
        startInput.reportValidity();
        endInput.reportValidity();
        if (!startInput.validity.valid || !endInput.validity.valid) {
            return;
        }

        const startDate = startInput.value;
        const endDate = endInput.value;
        if (startDate > endDate) {
            this.showToast('Invalid date range', 'Start Date must be on or before End Date.', 'error');
            return;
        }

        this.releaseUrls();
        this.pending = [];
        this.unlogged = [];
        this.period = this.formatPeriod(startDate, endDate);
        this.isGenerating = true;
        try {
            const timesheet = await getProjectTimesheet({ projectId: this.recordId, startDate, endDate, preview });
            this.pending = timesheet.pending.map(row => this.toPendingRow(row));
            this.unlogged = timesheet.unlogged.map(row => this.toRow(row));
            if (this.hasPending && !preview) {
                this.showToast('Download not available', 'Some timesheets are not approved yet. See the list below the button.', 'warning');
                return;
            }
            if (!timesheet.rows.length) {
                await LightningAlert.open({
                    label: 'Cannot generate timesheet PDF',
                    message: 'There are no attendance entries available for the selected period.',
                    theme: 'warning'
                });
                return;
            }

            await this.loadPdfLibraries();
            const logo = await this.loadLogo();
            const pdf = this.createPdf(timesheet, startDate, endDate, logo, this.hasPending);
            if (preview) {
                this.openPreview(pdf);
            } else {
                this.downloadPdf(pdf, timesheet.projectName, startDate, endDate);
                this.showToast('Download started', 'Your project timesheet PDF is ready.', 'success');
            }
        } catch (error) {
            const message = error?.body?.message || 'The PDF could not be generated. Try again.';
            this.showToast(preview ? 'Preview failed' : 'Download failed', message, 'error');
        } finally {
            this.isGenerating = false;
        }
    }

    get hasPending() {
        return this.pending.length > 0;
    }

    get hasUnlogged() {
        return this.unlogged.length > 0;
    }

    formatPeriod(startDate, endDate) {
        return startDate === endDate ? endDate : startDate + ' to ' + endDate;
    }

    toRow(row) {
        return {
            ...row,
            employeeName: row.employeeName || 'Unknown employee',
            timesheet: row.startDate && row.endDate ? this.formatPeriod(row.startDate, row.endDate) : 'No timesheet',
            mailto: row.contactEmail && 'mailto:' + row.contactEmail
        };
    }

    toPendingRow(row) {
        let contactName = row.contactName;
        if (!contactName) {
            contactName = row.submitted && !row.hasManager ? 'No manager set' : 'Name not available';
        }
        return {
            ...this.toRow(row),
            timesheet: row.startDate && row.endDate ? this.formatPeriod(row.startDate, row.endDate) : 'No dates',
            reason: row.submitted ? 'Manager has not approved' : 'Employee has not submitted, or it was sent back',
            contactName
        };
    }

    async loadPdfLibraries() {
        if (this.pdfLibrariesLoaded) {
            return;
        }
        await loadScript(this, jsPDF);
        await loadScript(this, jsPdfAutoTable);
        this.pdfLibrariesLoaded = true;
    }

    async loadLogo() {
        const response = await fetch(logoUrl);
        if (!response.ok) {
            throw new Error('Could not load the Timesheet logo.');
        }
        return new Uint8Array(await response.arrayBuffer());
    }

    // All employees together first, then each employee on their own page.
    createPdf({ projectName, rows, totalHours, billableHours }, startDate, endDate, logo, isDraft) {
        const doc = new window.jspdf.jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
        const title = `Timesheet_${startDate}_${endDate}`;
        doc.setProperties({ title });
        const project = 'Project: ' + projectName;
        const period = 'Period: ' + this.formatPeriod(startDate, endDate);

        this.addHoursTable(doc, {
            title,
            logo,
            details: [project, period, 'Billable Hours: ' + billableHours],
            rows,
            totalHours,
            showEmployee: true
        });
        this.groupByEmployee(rows).forEach(employee => {
            doc.addPage();
            this.addHoursTable(doc, {
                title,
                logo,
                details: [project, 'Employee: ' + employee.name, period],
                rows: employee.rows,
                totalHours: employee.totalHours
            });
        });

        const pageCount = doc.getNumberOfPages();
        if (pageCount > 1) {
            doc.setFontSize(9);
            doc.setTextColor(80, 80, 80);
            for (let page = 1; page <= pageCount; page++) {
                doc.setPage(page);
                doc.text('Page ' + page + ' of ' + pageCount, 195, 287, { align: 'right' });
            }
        }

        if (isDraft) {
            this.addDraftWatermark(doc, pageCount);
        }
        return doc.output('blob');
    }

    // Grouped by Id because two employees can have the same name.
    groupByEmployee(rows) {
        const employees = new Map();
        rows.forEach(row => {
            if (!employees.has(row.employeeId)) {
                employees.set(row.employeeId, { name: row.employeeName || 'Unknown employee', rows: [] });
            }
            employees.get(row.employeeId).rows.push(row);
        });
        return [...employees.values()]
            .map(employee => ({
                ...employee,
                // Hours have two decimals; rounding removes floating point noise from the sum
                totalHours: Math.round(employee.rows.reduce((sum, row) => sum + row.hours, 0) * 100) / 100
            }))
            .sort((a, b) => a.name.localeCompare(b.name));
    }

    addHoursTable(doc, { title, logo, details, rows, totalHours, showEmployee }) {
        doc.setFontSize(12);
        const detailLines = details.flatMap(detail => doc.splitTextToSize(detail, 180));
        const hoursColumn = showEmployee ? 3 : 2;

        doc.autoTable({
            head: [['Day', 'Date', ...(showEmployee ? ['Employee'] : []), 'Hours Worked']],
            body: rows.map(row => {
                const day = WEEKDAYS[new Date(row.workDate + 'T00:00:00Z').getUTCDay()];
                const employee = showEmployee ? [row.employeeName || 'Unknown employee'] : [];
                return [day, row.workDate, ...employee, String(row.hours)];
            }),
            foot: [[{ content: 'Total Hours Worked', colSpan: hoursColumn }, String(totalHours)]],
            margin: { top: 51 + detailLines.length * 6, bottom: 17, left: 15, right: 15 },
            theme: 'grid',
            headStyles: { fillColor: [0, 56, 101], fontSize: 12 },
            bodyStyles: { fontSize: 11 },
            footStyles: { fillColor: [157, 196, 75], textColor: [0, 56, 101], fontSize: 11 },
            columnStyles: {
                0: { cellWidth: showEmployee ? 30 : 'auto' },
                1: { cellWidth: showEmployee ? 30 : 'auto' },
                [hoursColumn]: { cellWidth: 33 }
            },
            didParseCell: ({ row, column, cell, section }) => {
                if (column.index === hoursColumn) {
                    cell.styles.halign = 'right';
                }
                if (section === 'body' && ['Saturday', 'Sunday'].includes(row.raw[0])) {
                    cell.styles.fillColor = [226, 226, 226];
                }
            },
            willDrawPage: () => {
                doc.addImage(logo, 'PNG', 165, 2, 30, 30);
                doc.setFontSize(22);
                doc.setTextColor(0, 56, 101);
                doc.text(title, 18, 25);
                doc.setDrawColor(123, 0, 166);
                doc.line(15, 34, 195, 34);
                doc.line(15, 35, 195, 35);
                doc.setFontSize(12);
                doc.setTextColor(0, 0, 0);
                detailLines.forEach((line, index) => doc.text(line, 15, 45 + index * 6));
            },
            rowPageBreak: 'avoid',
            showFoot: 'lastPage'
        });
    }

    addDraftWatermark(doc, pageCount) {
        const text = 'DRAFT - NOT APPROVED';
        doc.setFontSize(48);
        doc.setTextColor(200, 0, 0);
        // jsPDF rotates around the start of the text, so step back half its length along the 45 degree diagonal
        const offset = (doc.getTextWidth(text) / 2) * Math.SQRT1_2;
        for (let page = 1; page <= pageCount; page++) {
            doc.setPage(page);
            doc.setGState(new doc.GState({ opacity: 0.25 }));
            doc.text(text, 105 - offset, 148.5 + offset, { angle: 45 });
            doc.setGState(new doc.GState({ opacity: 1 }));
        }
    }

    openPreview(pdf) {
        this.previewUrl = URL.createObjectURL(pdf);
        const link = this.template.querySelector('.pdf-preview');
        link.href = this.previewUrl;
        link.click();
    }

    downloadPdf(pdf, projectName, startDate, endDate) {
        const fileName = projectName.replace(/[<>:"/\\|?*]/g, '_').trim() || 'Project';
        this.downloadUrl = URL.createObjectURL(pdf);
        const link = this.template.querySelector('.pdf-download');
        link.href = this.downloadUrl;
        this.downloadFileName = fileName + '_Timesheet_' + startDate + '_' + endDate + '.pdf';
        link.download = this.downloadFileName;
        link.click();
    }

    disconnectedCallback() {
        this.releaseUrls();
    }

    releaseUrls() {
        [this.downloadUrl, this.previewUrl].filter(Boolean).forEach(url => URL.revokeObjectURL(url));
        this.downloadUrl = undefined;
        this.previewUrl = undefined;
    }

    showToast(title, message, variant) {
        this.dispatchEvent(new ShowToastEvent({ title, message, variant }));
    }
}
