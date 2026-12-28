import { getSObjectValue } from '@salesforce/apex';
import getTimesheetRecords from '@salesforce/apex/GetTimesheet.getTimesheetRecords';
import getTimesheetLineItemsRecords from '@salesforce/apex/GetTimesheetLineItems.getTimesheetLineItemsRecords';
import imageLogo from '@salesforce/resourceUrl/dbtLogo';
import JS_PDF from '@salesforce/resourceUrl/jsPDF';
import jsPDFAutoTable from '@salesforce/resourceUrl/jsPdfAutotable';
import ABSENCE_HOURS from '@salesforce/schema/Timesheet__c.Absence_Hours__c';
import BILLABLE_HOURS from '@salesforce/schema/Timesheet__c.Billable_Hours__c';
import EMPLOYEE_NAME from '@salesforce/schema/Timesheet__c.Employee__r.Name';
import MANAGER_EMAIL from '@salesforce/schema/Timesheet__c.Employee__r.Client_Manager_email__c';
import MANAGER_NAME from '@salesforce/schema/Timesheet__c.Employee__r.Client_Manager__r.Name';
import END_DATE from '@salesforce/schema/Timesheet__c.End_Date__c';
import HOLIDAY_HOURS from '@salesforce/schema/Timesheet__c.Holiday_Hours__c';
import NON_BILLABLE_HOURS from '@salesforce/schema/Timesheet__c.Non_Billable_Hours__c';
import START_DATE from '@salesforce/schema/Timesheet__c.Start_Date__c';
import TOTAL_HOURS from '@salesforce/schema/Timesheet__c.Total_Hours__c';
import LightningAlert from 'lightning/alert';
import { loadScript } from 'lightning/platformResourceLoader';
import { LightningElement, api, track } from 'lwc';
import { ShowToastEvent } from 'lightning/platformShowToastEvent';

export default class PdfGenerator extends LightningElement {
    @api recordId;
    @track isGeneratingPDF = false;

    // Private properties
    Timesheet;
    TimesheetLineItems = [];
    weekdays = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

    tableRowStart = 45;

    // PDF Generation states
    jsPDFInitialized = false;
    loadError = false;
    isLoading = true;

    /**
     * @description Shows toast message
     */
    showToast(title, message, variant) {
        this.dispatchEvent(new ShowToastEvent({ title, message, variant }));
    }

    /**
     * @description Lifecycle hook to initialize PDF libraries
     */
    renderedCallback() {
        if (this.jsPDFInitialized) return;
        this.initializePDFLibraries();
    }

    /**
     * @description Initializes PDF libraries
     */
    initializePDFLibraries() {
        this.jsPDFInitialized = true;
        try {
            loadScript(this, JS_PDF)
            .then(() => loadScript(this, jsPDFAutoTable))
            .then(() => { this.isLoading = false; })
        } catch (error) {
            console.error('Error loading PDF libraries:', error);
            this.loadError = true;
            this.isLoading = false;
            this.showToast('Error', 'Failed to load PDF libraries', 'error');
        }
    }

    /**
     * @description Handles generate PDF button click
     */
    async handleClick() {
        if (!this.validatePDFGeneration()) return;

        try {
            this.isGeneratingPDF = true;
            await this.generateData();
        } catch (error) {
            console.error('Error generating PDF:', error);
            this.showToast('Error', error?.body?.message || 'Failed to generate PDF', 'error');
        } finally {
            this.isGeneratingPDF = false;
        }
    }

    /**
     * @description Validates PDF generation
     */
    validatePDFGeneration() {
        if (this.loadError) {
            this.showToast('Error', 'PDF libraries failed to load', 'error');
            return false;
        }
        if (this.isLoading) {
            this.showToast('Warning', 'Please wait, libraries are loading', 'warning');
            return false;
        }
        return true;
    }

    /**
     * @description Generates data and creates PDF
     */
    async generateData() {
        try {
            const timesheetData = await getTimesheetRecords({ recID: this.recordId });
            this.Timesheet = timesheetData;

            const lineItems = await getTimesheetLineItemsRecords({ recId: this.recordId });
            if (!this.processLineItems(lineItems)) {
                await LightningAlert.open({
                    label: 'Cannot generate timesheet PDF',
                    message: 'There are no attendance entries available for this timesheet period.',
                    theme: 'warning'
                });
                return;
            }

            await this.handleGeneratePDF();
            this.showToast('Success', 'PDF generated successfully', 'success');
        } catch (error) {
            console.error('Error generating data:', error);
            throw error;
        }
    }

    /**
     * Helper — parse "YYYY-MM-DD" or ISO strings as a local Date (so no UTC shift)
     */
    parseDateAsLocal(dateStr) {
        if (!dateStr) return null;
        // If it's already a Date instance, construct a local-midnight date from its Y/M/D
        if (dateStr instanceof Date) return new Date(dateStr.getFullYear(), dateStr.getMonth(), dateStr.getDate());

        // If string (ISO or "YYYY-MM-DD"), extract YYYY-MM-DD safely
        const ymd = String(dateStr).split('T')[0].split(' ')[0];
        const parts = ymd.split('-');
        if (parts.length < 3) return null;
        const year = parseInt(parts[0], 10);
        const month = parseInt(parts[1], 10) - 1; // monthIndex
        const day = parseInt(parts[2], 10);
        return new Date(year, month, day); // local midnight
    }

    /**
     * Helper — format a Date (local) into "YYYY-MM-DD"
     */
    formatYMD(date) {
        const y = date.getFullYear();
        const m = String(date.getMonth() + 1).padStart(2, '0');
        const d = String(date.getDate()).padStart(2, '0');
        return `${y}-${m}-${d}`;
    }

    /**
     * Generate normalized "YYYY-MM-DD" from whatever Salesforce returned for the line item date.
     * Handles "YYYY-MM-DD", "YYYY-MM-DDTHH:mm:ssZ", Date objects, etc.
     */
    extractYMDFromSFDate(sfDate) {
        if (!sfDate) return '';
        if (sfDate instanceof Date) return this.formatYMD(sfDate);
        return String(sfDate).split('T')[0].split(' ')[0];
    }

    /**
     * Reads a timesheet field through its schema import, so it works with and without the package namespace.
     */
    fieldValue(field) {
        return this.Timesheet ? getSObjectValue(this.Timesheet, field) : undefined;
    }

    get startDate() {
        return this.fieldValue(START_DATE);
    }

    get endDate() {
        return this.fieldValue(END_DATE);
    }

    /**
     * Builds daily report rows when there is attendance within the timesheet period.
     */
    processLineItems(lineItems) {
        this.TimesheetLineItems = [];
        const startDate = this.extractYMDFromSFDate(this.startDate);
        const endDate = this.extractYMDFromSFDate(this.endDate);
        if (!lineItems?.length || !startDate || !endDate || startDate > endDate) {
            return false;
        }

        const hoursByDate = new Map();
        for (const item of lineItems) {
            const date = this.extractYMDFromSFDate(item.workDate);
            if (date >= startDate && date <= endDate) {
                hoursByDate.set(date, String(item.duration ?? 0));
            }
        }
        if (!hoursByDate.size) {
            return false;
        }

        const dateCursor = this.parseDateAsLocal(startDate);
        const lastDate = this.parseDateAsLocal(endDate);
        while (dateCursor <= lastDate) {
            const date = this.formatYMD(dateCursor);
            this.TimesheetLineItems.push({
                workDate: date,
                duration: hoursByDate.get(date) ?? '0',
                Day: this.weekdays[dateCursor.getDay()]
            });
            dateCursor.setDate(dateCursor.getDate() + 1);
        }
        return this.TimesheetLineItems.length > 0;
    }

    /**
     * @description Generates PDF
     */
    async handleGeneratePDF() {
        const doc = new window.jspdf.jsPDF({
            orientation: 'portrait',
            unit: 'mm',
            format: 'a4'
        });

        this.addTable(doc, this.addHeader(doc));

        doc.save(`${this.fieldValue(EMPLOYEE_NAME) || "Unknown Contractor"}_Timesheet_${this.endDate || 'generated'}.pdf`);
    }

    /**
     * @description Adds header to PDF and returns the position where the table starts
     */
    addHeader(doc) {
        const contractorName = this.fieldValue(EMPLOYEE_NAME) || "Unknown Contractor";
        const clientManagerName = this.fieldValue(MANAGER_NAME) || "Unknown Manager";
        const clientManagerEmail = this.fieldValue(MANAGER_EMAIL) || "No Email Provided";
        const fortnightEnding = this.endDate || "Unknown Date";
        const leaveHours = (this.fieldValue(ABSENCE_HOURS) || 0) + (this.fieldValue(HOLIDAY_HOURS) || 0);
        const lines = [
            "Name: " + contractorName,
            "Period Ending: " + fortnightEnding,
            "Name of Manager: " + clientManagerName,
            "Manager Email: " + clientManagerEmail,
            "Billable Hours: " + (this.fieldValue(BILLABLE_HOURS) || 0),
            "Non-Billable Hours: " + (this.fieldValue(NON_BILLABLE_HOURS) || 0)
        ];
        // The table lists worked hours only, so name the leave that is part of the total.
        if (leaveHours) {
            lines.push("Leave/Holiday Hours: " + leaveHours);
        }
        lines.push("Total Hours: " + (this.fieldValue(TOTAL_HOURS) || 0));

        const pic = new Image();
        pic.src = imageLogo;

        doc.setFontSize(22);
        doc.setTextColor(0, 56, 101);
        doc.text(`Timesheet_${this.startDate || 'NA'}_${this.endDate || 'Na'}`, 18, this.tableRowStart - 20);
        doc.setFontSize(12);
        doc.setTextColor(0, 0, 0);

        doc.setDrawColor(123, 0, 166);
        doc.line(15, 34, 195, 34);
        doc.line(15, 35, 195, 35);
        
        doc.addImage(pic, 165, 2, 30, 30);
        lines.forEach((line, index) => doc.text(line, 15, this.tableRowStart + index * 10));
        return this.tableRowStart + lines.length * 10;
    }

    /**
     * @description Adds table to PDF
     */
    addTable(doc, startY) {
        const columns = [
            { header: 'Day', dataKey: 'Day' },
            { header: 'Date', dataKey: 'workDate' },
            { header: 'Hours_Worked', dataKey: 'duration' }
        ];

        doc.autoTable({
            startY,
            columns: columns,
            body: this.TimesheetLineItems,
            theme: 'grid',
            headStyles: {
                fillColor: [0, 56, 101],
                textColor: [255, 255, 255],
                fontSize: 13,
                fontStyle: 'bold',
                cellPadding: 2.5,
                valign: 'middle',
                halign: 'center'
            },
            bodyStyles: {
                fontSize: 11,
                cellPadding: 1.5,
                valign: 'middle',
                halign: 'center'
            },
            didParseCell: this.handleCellStyling
        });
    }

    /**
     * @description Handles cell styling
     */
    handleCellStyling(data) {
        const { row, cell, column } = data;
        const day = row.raw?.Day;
        const duration = row.raw?.duration;

        if (column.dataKey === 'duration' && duration === '0') {
            cell.styles.fillColor = [255, 207, 170];
        }

        if (day === 'Saturday' || day === 'Sunday') {
            cell.styles.fillColor = [230, 230, 230];
        }
    }

    get generateButtonLabel() {
        return this.isGeneratingPDF ? 'Generating PDF...' : 'Generate PDF';
    }

    get isButtonDisabled() {
        return this.isGeneratingPDF || this.isLoading;
    }
}
