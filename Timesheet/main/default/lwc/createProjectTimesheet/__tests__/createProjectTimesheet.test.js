import { createElement } from 'lwc';
import CreateProjectTimesheet from 'c/createProjectTimesheet';
import LightningAlert from 'lightning/alert';
import getProjectTimesheet from '@salesforce/apex/ProjectTimesheetExportController.getProjectTimesheet';

jest.mock('@salesforce/apex/ProjectTimesheetExportController.getProjectTimesheet', () => ({ default: jest.fn() }), {
    virtual: true
});
jest.mock('@salesforce/customPermission/Export_Project_Timesheet', () => ({ default: true }), { virtual: true });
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

const WATERMARK = 'DRAFT - NOT APPROVED';
const AMY = {
    id: 't1',
    employeeName: 'Amy',
    startDate: '2026-12-14',
    endDate: '2026-12-20',
    hours: 32,
    submitted: false,
    hasManager: true,
    contactName: 'Amy',
    contactEmail: 'amy@example.test'
};
const SAM = {
    ...AMY,
    id: 't2',
    employeeName: 'Sam',
    submitted: true,
    contactName: 'Mia',
    contactEmail: 'mia@example.test'
};

function response(overrides = {}) {
    return {
        projectName: 'Apollo',
        rows: [{ workDate: '2026-12-14', employeeId: 'e1', employeeName: 'Amy', hours: 8 }],
        totalHours: 8,
        billableHours: 8,
        pending: [],
        unlogged: [],
        ...overrides
    };
}

const flush = async () => {
    for (let i = 0; i < 30; i++) {
        await Promise.resolve();
    }
};

describe('c-create-project-timesheet', () => {
    let element;
    let doc;
    let clicked;
    let toasts;

    beforeEach(() => {
        doc = {
            internal: {},
            splitTextToSize: jest.fn(text => [text]),
            getNumberOfPages: jest.fn(() => 2),
            getTextWidth: jest.fn(() => 100),
            output: jest.fn(() => 'pdf-blob'),
            GState: jest.fn()
        };
        ['addPage', 'setFontSize', 'setProperties', 'autoTable', 'setPage', 'setTextColor', 'setGState', 'text'].forEach(name => {
            doc[name] = jest.fn();
        });
        window.jspdf = { jsPDF: jest.fn(() => doc) };
        global.fetch = jest.fn(async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(1) }));
        let urls = 0;
        URL.createObjectURL = jest.fn(() => 'blob:' + ++urls);
        URL.revokeObjectURL = jest.fn();
        clicked = [];
        jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function () {
            clicked.push({ href: this.href, target: this.target, download: this.download });
        });
        toasts = [];
        LightningAlert.open = jest.fn().mockResolvedValue();

        element = createElement('c-create-project-timesheet', { is: CreateProjectTimesheet });
        element.recordId = 'a00000000000001';
        element.addEventListener('lightning__showtoast', event => toasts.push(event.detail));
        document.body.appendChild(element);
    });

    afterEach(() => {
        document.body.replaceChildren();
        jest.restoreAllMocks();
        getProjectTimesheet.mockReset();
    });

    const cells = table =>
        [...element.shadowRoot.querySelectorAll(`table.${table} tbody tr`)].map(row =>
            [...row.querySelectorAll('td')].map(cell => cell.textContent)
        );
    const watermarks = () => doc.text.mock.calls.filter(call => call[0] === WATERMARK).length;

    async function press(button, result) {
        getProjectTimesheet.mockResolvedValue(result);
        for (const [name, value] of [['start-date', '2026-12-14'], ['end-date', '2026-12-20']]) {
            const input = element.shadowRoot.querySelector('.' + name);
            input.value = value;
            input.validity = { valid: true };
            input.reportValidity = jest.fn();
        }
        element.shadowRoot.querySelector('lightning-button.' + button).click();
        await flush();
    }

    it('downloads without a watermark when everything is approved', async () => {
        await press('download', response());

        expect(getProjectTimesheet).toHaveBeenCalledWith({
            projectId: 'a00000000000001',
            startDate: '2026-12-14',
            endDate: '2026-12-20',
            preview: false
        });
        expect(clicked).toEqual([
            { href: 'blob:1', target: '', download: 'Apollo_Timesheet_2026-12-14_2026-12-20.pdf' }
        ]);
        expect(watermarks()).toBe(0);
        expect(cells('pending')).toEqual([]);
    });

    it('adds a page with a total for each employee after the combined table', async () => {
        const row = (workDate, employeeId, employeeName, hours) => ({ workDate, employeeId, employeeName, hours });
        await press('download', response({
            rows: [
                row('2026-12-14', 'e2', 'Sam', 0.1),
                row('2026-12-14', 'e3', 'Amy', 5),
                row('2026-12-15', 'e2', 'Sam', 0.2),
                row('2026-12-15', 'e1', 'Amy', 7)
            ],
            totalHours: 12.3
        }));

        const tables = doc.autoTable.mock.calls.map(([table]) => ({
            head: table.head[0],
            body: table.body,
            total: table.foot[0][1]
        }));
        expect(tables[0].head).toEqual(['Day', 'Date', 'Employee', 'Hours Worked']);
        expect(tables[0].body).toHaveLength(4);
        expect(tables[0].total).toBe('12.3');
        const head = ['Day', 'Date', 'Hours Worked'];
        // Two people called Amy stay apart
        expect(tables.slice(1)).toEqual([
            { head, body: [['Monday', '2026-12-14', '5']], total: '5' },
            { head, body: [['Tuesday', '2026-12-15', '7']], total: '7' },
            { head, body: [['Monday', '2026-12-14', '0.1'], ['Tuesday', '2026-12-15', '0.2']], total: '0.3' }
        ]);
        expect(doc.addPage).toHaveBeenCalledTimes(3);
    });

    it('blocks the download and lists who has to act', async () => {
        const noManager = { ...SAM, id: 't3', employeeName: 'Zoe', hasManager: false, contactName: null, contactEmail: null };
        const hiddenManager = { ...noManager, id: 't4', employeeName: null, hasManager: true };
        await press('download', response({ rows: [], pending: [AMY, SAM, noManager, hiddenManager] }));

        const week = '2026-12-14 to 2026-12-20';
        const employee = 'Employee has not submitted, or it was sent back';
        const manager = 'Manager has not approved';
        expect(cells('pending')).toEqual([
            ['Amy', week, '32', employee, 'Amy', 'amy@example.test'],
            ['Sam', week, '32', manager, 'Mia', 'mia@example.test'],
            ['Zoe', week, '32', manager, 'No manager set', 'No email'],
            ['Unknown employee', week, '32', manager, 'Name not available', 'No email']
        ]);
        expect(element.shadowRoot.querySelector('table.pending a').href).toBe('mailto:amy@example.test');
        expect(clicked).toEqual([]);
        expect(LightningAlert.open).not.toHaveBeenCalled();
        expect(toasts).toEqual([expect.objectContaining({ title: 'Download not available', variant: 'warning' })]);
    });

    it('previews pending hours in a new tab with a watermark on every page', async () => {
        await press('preview', response({ pending: [SAM] }));

        expect(getProjectTimesheet.mock.calls[0][0].preview).toBe(true);
        expect(clicked).toEqual([{ href: 'blob:1', target: '_blank', download: '' }]);
        expect(watermarks()).toBe(2);
        expect(cells('pending')).toHaveLength(1);
        expect(element.shadowRoot.querySelector('.preview-link').href).toBe('blob:1');
    });

    it('previews the final PDF without a watermark when everything is approved', async () => {
        await press('preview', response());

        expect(clicked).toHaveLength(1);
        expect(watermarks()).toBe(0);
    });

    it('warns about assigned employees without hours but still downloads', async () => {
        const missing = { id: 'e1', employeeName: 'Max', contactEmail: 'max@example.test', startDate: null, endDate: null };
        const open = { ...missing, id: 't5', employeeName: 'Ola', startDate: '2026-12-14', endDate: '2026-12-20' };
        await press('download', response({ unlogged: [open, missing] }));

        expect(cells('unlogged')).toEqual([
            ['Ola', '2026-12-14 to 2026-12-20', 'max@example.test'],
            ['Max', 'No timesheet', 'max@example.test']
        ]);
        expect(clicked).toHaveLength(1);
    });

    it('clears the old list and PDF on the next run', async () => {
        await press('preview', response({ pending: [SAM] }));
        await press('download', response());

        expect(cells('pending')).toEqual([]);
        expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:1');
        expect(element.shadowRoot.querySelector('.preview-link')).toBeNull();
    });

    it('says so when there are no hours at all', async () => {
        await press('preview', response({ rows: [] }));

        expect(LightningAlert.open).toHaveBeenCalled();
        expect(clicked).toEqual([]);
    });
});
