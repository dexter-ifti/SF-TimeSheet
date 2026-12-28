public with sharing class ProjectTimesheetExportController {
    private static final Integer AGGREGATE_QUERY_LIMIT = 2000;

    @AuraEnabled
    public static Map<String, Object> getProjectTimesheet(Id projectId, Date startDate, Date endDate) {
        if (projectId == null || projectId.getSObjectType() != Project__c.SObjectType) {
            throw new AuraHandledException('Open a project to download its timesheet.');
        }
        if (startDate == null || endDate == null || startDate > endDate) {
            throw new AuraHandledException('Enter a valid start and end date.');
        }

        if (!PtoController.hasPermission('Export_Project_Timesheet')) {
            throw new AuraHandledException('You do not have permission to export project timesheets.');
        }

        try {
            List<Project__c> projects = [
                SELECT Name FROM Project__c WHERE Id = :projectId WITH USER_MODE
            ];
            if (projects.isEmpty()) {
                throw new AuraHandledException('You do not have access to this project.');
            }

            TimesheetDownloadGuard.assertRangeDownloadable(projectId, startDate, endDate);

            List<AggregateResult> attendance = [
                SELECT Date__c workDate, Timesheet__r.Employee__r.Name employeeName, SUM(Duration__c) hours
                FROM Timesheet_Line_Item__c
                WHERE Project__c = :projectId AND Type__c = 'Attendance'
                    AND Date__c >= :startDate AND Date__c <= :endDate
                WITH USER_MODE
                GROUP BY Date__c, Timesheet__r.Employee__c, Timesheet__r.Employee__r.Name
                ORDER BY Date__c, Timesheet__r.Employee__r.Name, Timesheet__r.Employee__c
                LIMIT :AGGREGATE_QUERY_LIMIT
            ];
            if (attendance.size() == AGGREGATE_QUERY_LIMIT) {
                throw new AuraHandledException('This export has too many rows. Select a shorter date range.');
            }

            Decimal totalHours = 0;
            for (AggregateResult row : attendance) {
                totalHours += (Decimal) row.get('hours');
            }
            List<AggregateResult> billableAttendance = [
                SELECT SUM(Duration__c) hours
                FROM Timesheet_Line_Item__c
                WHERE Project__c = :projectId AND Type__c = 'Attendance' AND Billable__c = 'Yes'
                    AND Date__c >= :startDate AND Date__c <= :endDate
                WITH USER_MODE
            ];
            Decimal billableHours = billableAttendance.isEmpty() ? null : (Decimal) billableAttendance[0].get('hours');
            return new Map<String, Object>{
                'projectName' => projects[0].Name,
                'rows' => attendance,
                'totalHours' => totalHours,
                'billableHours' => billableHours == null ? 0 : billableHours
            };
        } catch (QueryException error) {
            throw new AuraHandledException('Could not read project timesheet data. Check your access or select a shorter date range.');
        }
    }
}
