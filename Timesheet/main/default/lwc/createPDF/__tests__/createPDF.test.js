import { createElement } from 'lwc';
import CreatePDF from 'c/createPDF';
import getTimesheetRecords from '@salesforce/apex/GetTimesheet.getTimesheetRecords';
import getTimesheetLineItemsRecords from '@salesforce/apex/GetTimesheetLineItems.getTimesheetLineItemsRecords';

let mockPrefix = '';

jest.mock('@salesforce/apex/GetTimesheet.getTimesheetRecords', () => ({ default: jest.fn() }), { virtual: true });
jest.mock(
    '@salesforce/apex/GetTimesheetLineItems.getTimesheetLineItemsRecords',
    () => ({ default: jest.fn() }),
    { virtual: true }
);
// In the package the compiler adds the namespace to schema imports; do the same here.
jest.mock(
    '@salesforce/apex',
    () => ({
        getSObjectValue: (record, field) =>
            field.fieldApiName
                .split('.')
                .map(part => (/__[cr]$/.test(part) ? mockPrefix + part : part))
                .reduce((value, part) => value?.[part], record)
    }),
    { virtual: true }
);
// The default stub drops the toast's message.
jest.mock(
    'lightning/platformShowToastEvent',
    () => ({
        ShowToastEvent: class extends CustomEvent {
            constructor(detail) {
                super('lightning__showtoast', { detail, bubbles: true, composed: true });
            }
        }
    }),
    { virtual: true }
);
jest.mock('lightning/platformResourceLoader', () => ({ loadScript: () => Promise.resolve() }), { virtual: true });

const flush = async () => {
    for (let i = 0; i < 20; i++) {
        await Promise.resolve();
    }
};

async function generate(timesheet, lineItems) {
    const doc = { text: jest.fn(), autoTable: jest.fn(), save: jest.fn() };
    ['setFontSize', 'setTextColor', 'setDrawColor', 'line', 'addImage'].forEach(name => {
        doc[name] = jest.fn();
    });
    window.jspdf = { jsPDF: jest.fn(() => doc) };
    getTimesheetRecords.mockResolvedValue(timesheet);
    getTimesheetLineItemsRecords.mockResolvedValue(lineItems);

    const element = createElement('c-create-pdf', { is: CreatePDF });
    document.body.appendChild(element);
    await flush();
    element.shadowRoot.querySelector('lightning-button').click();
    await flush();
    return {
        doc,
        text: doc.text.mock.calls.map(call => call[0]),
        table: doc.autoTable.mock.calls[0]?.[0]
    };
}

function timesheet(p, overrides = {}) {
    return {
        [`${p}Start_Date__c`]: '2026-12-25',
        [`${p}End_Date__c`]: '2026-12-27',
        [`${p}Billable_Hours__c`]: 5,
        [`${p}Non_Billable_Hours__c`]: 3,
        [`${p}Absence_Hours__c`]: 0,
        [`${p}Holiday_Hours__c`]: 0,
        [`${p}Total_Hours__c`]: 8,
        [`${p}Employee__r`]: {
            Name: 'Amy',
            [`${p}Client_Manager_email__c`]: 'manager@example.com',
            [`${p}Client_Manager__r`]: { Name: 'Sam' }
        },
        ...overrides
    };
}

describe('c-create-pdf', () => {
    afterEach(() => {
        document.body.replaceChildren();
        mockPrefix = '';
    });

    it.each(['', 'dbt__'])('fills header and table with field prefix "%s"', async prefix => {
        mockPrefix = prefix;
        const { doc, text, table } = await generate(timesheet(prefix), [{ workDate: '2026-12-25', duration: 8 }]);

        expect(text).toEqual([
            'Timesheet_2026-12-25_2026-12-27',
            'Name: Amy',
            'Period Ending: 2026-12-27',
            'Name of Manager: Sam',
            'Manager Email: manager@example.com',
            'Billable Hours: 5',
            'Non-Billable Hours: 3',
            'Total Hours: 8'
        ]);
        expect(table.body.map(row => [row.Day, row.workDate, row.duration])).toEqual([
            ['Friday', '2026-12-25', '8'],
            ['Saturday', '2026-12-26', '0'],
            ['Sunday', '2026-12-27', '0']
        ]);
        expect(doc.save).toHaveBeenCalledWith('Amy_Timesheet_2026-12-27.pdf');
    });

    it('names the leave that is part of the total', async () => {
        const { text, table } = await generate(
            timesheet('', { Absence_Hours__c: 8, Holiday_Hours__c: 8, Total_Hours__c: 24 }),
            [{ workDate: '2026-12-25', duration: 8 }]
        );
        expect(text.slice(-2)).toEqual(['Leave/Holiday Hours: 16', 'Total Hours: 24']);
        expect(table.startY).toBe(125);
    });

    it('still generates when the timesheet has no employee', async () => {
        const { text } = await generate(timesheet('', { Employee__r: undefined }), [
            { workDate: '2026-12-25', duration: 8 }
        ]);
        expect(text).toContain('Name: Unknown Contractor');
        expect(text).toContain('Total Hours: 8');
    });

    it('shows why a refused timesheet cannot be downloaded', async () => {
        const message = 'This timesheet can be downloaded only after it is submitted or approved.';
        const onToast = jest.fn();
        document.body.addEventListener('lightning__showtoast', onToast, { once: true });
        const { doc } = await generate(Promise.reject({ body: { message } }), []);

        expect(onToast.mock.calls[0][0].detail).toMatchObject({ message, variant: 'error' });
        expect(doc.save).not.toHaveBeenCalled();
    });
});
