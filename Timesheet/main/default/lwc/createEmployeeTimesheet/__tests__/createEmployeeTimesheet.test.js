import { createElement } from 'lwc';
import CreateEmployeeTimesheet from 'c/createEmployeeTimesheet';
import getEmployee from '@salesforce/apex/GetEmployeeDetails.getEmployee';
import getTimesheetsLineItems from '@salesforce/apex/GetRangeOfTimesheetsLineItems.getTimesheetsLineItems';

let mockPrefix = '';

jest.mock('@salesforce/apex/GetEmployeeDetails.getEmployee', () => ({ default: jest.fn() }), { virtual: true });
jest.mock(
    '@salesforce/apex/GetRangeOfTimesheetsLineItems.getTimesheetsLineItems',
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

async function generate(prefix, lineItems) {
    mockPrefix = prefix;
    const doc = { text: jest.fn(), autoTable: jest.fn(), save: jest.fn(), splitTextToSize: text => [text] };
    ['setFontSize', 'setTextColor', 'setDrawColor', 'line', 'addImage'].forEach(name => {
        doc[name] = jest.fn();
    });
    window.jspdf = { jsPDF: jest.fn(() => doc) };
    getEmployee.mockResolvedValue({
        Name: 'Amy',
        [`${prefix}Client_Manager_email__c`]: 'manager@example.com',
        [`${prefix}Client_Manager__r`]: { Name: 'Sam' }
    });
    getTimesheetsLineItems.mockResolvedValue(lineItems);

    const element = createElement('c-create-employee-timesheet', { is: CreateEmployeeTimesheet });
    document.body.appendChild(element);
    await flush();
    element.shadowRoot.querySelector('.start-date').value = '2026-12-24';
    element.shadowRoot.querySelector('.end-date').value = '2026-12-26';
    const click = async () => {
        element.shadowRoot.querySelector('lightning-button').click();
        await flush();
    };
    await click();
    return { doc, click };
}

describe('c-create-employee-timesheet', () => {
    afterEach(() => {
        document.body.replaceChildren();
    });

    it.each(['', 'dbt__'])('adds up projects and hours with field prefix "%s"', async prefix => {
        const { doc, click } = await generate(prefix, [
            { workDate: '2026-12-24', projectName: 'Portal', billable: 'Yes', duration: 0.1 },
            { workDate: '2026-12-24', projectName: 'Internal', billable: 'No', duration: 0.2 },
            { workDate: '2026-12-25', projectName: 'Portal', billable: 'Yes', duration: 8 }
        ]);
        await click(); // a second download must not add to the first one's totals

        expect(doc.save).toHaveBeenCalledTimes(2);
        const text = doc.text.mock.calls.map(call => String(call[0])).slice(-7);
        expect(text).toEqual([
            'Name of Contractor: Amy',
            'Project: Portal, Internal',
            'Name of Manager: Sam',
            'Period Ending: 2026-12-26',
            'Please email Completed & Signed to: manager@example.com',
            'Billable Hours: 8.1',
            'Non-Billable Hours: 0.2'
        ]);
        const table = doc.autoTable.mock.calls[1][0];
        expect(table.body.map(row => [row.Day, row.workDate, row.duration])).toEqual([
            ['Thursday', '2026-12-24', '0.3'],
            ['Friday', '2026-12-25', '8'],
            ['Saturday', '2026-12-26', '0']
        ]);
        expect(table.foot).toEqual([{ Day: 'Total', workDate: '3', duration: '8.3' }]);
    });

    it('shows why a refused period cannot be downloaded', async () => {
        const message = 'Not submitted yet: Amy (2026-12-21 to 2026-12-27).';
        const toasts = [];
        const onToast = event => toasts.push(event.detail);
        document.body.addEventListener('lightning__showtoast', onToast);
        const { doc } = await generate('', Promise.reject({ body: { message } }));
        document.body.removeEventListener('lightning__showtoast', onToast);

        expect(toasts).toContainEqual(expect.objectContaining({ message, variant: 'error' }));
        expect(doc.save).not.toHaveBeenCalled();
    });
});
