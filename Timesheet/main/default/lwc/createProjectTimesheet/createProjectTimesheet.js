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

    async handleDownload() {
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

        this.releaseDownloadUrl();
        this.isGenerating = true;
        try {
            const timesheet = await getProjectTimesheet({ projectId: this.recordId, startDate, endDate });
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
            this.downloadPdf(timesheet, startDate, endDate, logo);
            this.showToast('Download started', 'Your project timesheet PDF is ready.', 'success');
        } catch (error) {
            const message = error?.body?.message || 'The PDF could not be generated. Try again.';
            this.showToast('Download failed', message, 'error');
        } finally {
            this.isGenerating = false;
        }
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

    downloadPdf({ projectName, rows, totalHours, billableHours }, startDate, endDate, logo) {
        const doc = new window.jspdf.jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
        doc.setFontSize(12);
        const projectLines = doc.splitTextToSize('Project: ' + projectName, 180);
        const periodY = 45 + projectLines.length * 6;
        const period = startDate === endDate ? endDate : startDate + ' to ' + endDate;
        const tableY = periodY + 18;
        const title = `Timesheet_${startDate}_${endDate}`;
        doc.setProperties({ title });

        doc.autoTable({
            head: [['Day', 'Date', 'Employee', 'Hours Worked']],
            body: rows.map(row => {
                const day = WEEKDAYS[new Date(row.workDate + 'T00:00:00Z').getUTCDay()];
                return [day, row.workDate, row.employeeName || 'Unknown employee', String(row.hours)];
            }),
            foot: [[{ content: 'Total Hours Worked', colSpan: 3 }, String(totalHours)]],
            margin: { top: tableY, bottom: 17, left: 15, right: 15 },
            theme: 'grid',
            headStyles: { fillColor: [0, 56, 101], fontSize: 12 },
            bodyStyles: { fontSize: 11 },
            footStyles: { fillColor: [157, 196, 75], textColor: [0, 56, 101], fontSize: 11 },
            columnStyles: { 0: { cellWidth: 30 }, 1: { cellWidth: 30 }, 3: { cellWidth: 33 } },
            didParseCell: ({ row, column, cell, section }) => {
                if (column.index === 3) {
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
                doc.text(projectLines, 15, 45);
                doc.text('Period: ' + period, 15, periodY);
                doc.text('Billable Hours: ' + billableHours, 15, periodY + 6);
            },
            rowPageBreak: 'avoid',
            showFoot: 'lastPage'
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

        const fileName = projectName.replace(/[<>:"/\\|?*]/g, '_').trim() || 'Project';
        this.downloadUrl = URL.createObjectURL(doc.output('blob'));
        const link = this.template.querySelector('.pdf-download');
        link.href = this.downloadUrl;
        this.downloadFileName = fileName + '_Timesheet_' + startDate + '_' + endDate + '.pdf';
        link.download = this.downloadFileName;
        link.click();
    }

    disconnectedCallback() {
        this.releaseDownloadUrl();
    }

    releaseDownloadUrl() {
        if (this.downloadUrl) {
            URL.revokeObjectURL(this.downloadUrl);
            this.downloadUrl = undefined;
        }
    }

    showToast(title, message, variant) {
        this.dispatchEvent(new ShowToastEvent({ title, message, variant }));
    }
}
