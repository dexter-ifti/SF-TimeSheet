/**
 * @description Allows individual and employee timesheet PDFs only for hours that are submitted or approved.
 *              The project PDF is stricter, see ProjectTimesheetExportController.
 */
public with sharing class TimesheetDownloadGuard {
    private static final Set<String> DOWNLOADABLE = new Set<String>{ 'Submitted', 'Approved' };
    private static final Integer MAX_NAMED = 5;

    /**
     * @description Refuses a timesheet that is new or has no status.
     */
    public static void assertDownloadable(String status) {
        if (!DOWNLOADABLE.contains(status)) {
            throw error('This timesheet can be downloaded only after it is submitted or approved.');
        }
    }

    /**
     * @description Refuses a date range when any attendance in it is on a timesheet that is not submitted or approved.
     * @param employeeId The employee the PDF is for
     */
    public static void assertRangeDownloadable(Id employeeId, Date startDate, Date endDate) {
        List<AggregateResult> open = [
            SELECT Timesheet__r.Employee__r.Name employeeName, Timesheet__r.Start_Date__c startDate,
                Timesheet__r.End_Date__c endDate
            FROM Timesheet_Line_Item__c
            WHERE Timesheet__r.Employee__c = :employeeId
                AND Type__c = 'Attendance'
                AND Date__c >= :startDate AND Date__c <= :endDate
                AND (Timesheet__r.Status__c = NULL OR Timesheet__r.Status__c NOT IN :DOWNLOADABLE)
            WITH USER_MODE
            GROUP BY Timesheet__c, Timesheet__r.Employee__r.Name, Timesheet__r.Start_Date__c, Timesheet__r.End_Date__c
            ORDER BY Timesheet__r.Start_Date__c, Timesheet__r.Employee__r.Name
            LIMIT :MAX_NAMED + 1
        ];
        if (open.isEmpty()) {
            return;
        }

        List<String> names = new List<String>();
        for (AggregateResult row : open) {
            if (names.size() == MAX_NAMED) {
                names.add('and more');
                break;
            }
            String name = (String) row.get('employeeName');
            names.add((name == null ? 'Unknown employee' : name)
                + ' (' + String.valueOf((Date) row.get('startDate')) + ' to ' + String.valueOf((Date) row.get('endDate')) + ')');
        }
        throw error('All timesheets in the selected period must be submitted or approved before you can download the PDF. '
            + 'Not submitted yet: ' + String.join(names, ', ') + '.');
    }

    private static AuraHandledException error(String message) {
        AuraHandledException e = new AuraHandledException(message);
        e.setMessage(message);
        return e;
    }
}
