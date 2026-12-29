public with sharing class ProjectTimesheetExportController {
    private static final Integer AGGREGATE_QUERY_LIMIT = 2000;

    /**
     * @description Hours for the project PDF, with the timesheets that hold it up.
     *              A download gets no hours until every timesheet with attendance in it is approved.
     *              A preview gets all logged hours; the caller marks it as a draft while "pending" is not empty.
     * @return projectName, rows, totalHours, billableHours, pending (not approved, blocks the download) and
     *         unlogged (assigned employees who may still owe hours, a warning only)
     */
    @AuraEnabled
    public static Map<String, Object> getProjectTimesheet(Id projectId, Date startDate, Date endDate, Boolean preview) {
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

            List<AggregateResult> attendance = [
                SELECT Date__c workDate, Timesheet__r.Employee__c employeeId, Timesheet__r.Employee__r.Name employeeName,
                    SUM(Duration__c) hours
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

            // Read after the hours, so a timesheet reopened in between still blocks the download.
            Map<Id, Decimal> hoursByTimesheet = new Map<Id, Decimal>();
            for (AggregateResult row : [
                SELECT Timesheet__c timesheetId, SUM(Duration__c) hours
                FROM Timesheet_Line_Item__c
                WHERE Project__c = :projectId AND Type__c = 'Attendance'
                    AND Date__c >= :startDate AND Date__c <= :endDate
                WITH USER_MODE
                GROUP BY Timesheet__c
            ]) {
                hoursByTimesheet.put((Id) row.get('timesheetId'), (Decimal) row.get('hours'));
            }
            List<Map<String, Object>> pending = getPending(hoursByTimesheet);
            Boolean blocked = preview != true && !pending.isEmpty();
            return new Map<String, Object>{
                'projectName' => projects[0].Name,
                'rows' => blocked ? new List<AggregateResult>() : attendance,
                'totalHours' => blocked ? 0 : totalHours,
                'billableHours' => blocked || billableHours == null ? 0 : billableHours,
                'pending' => pending,
                'unlogged' => getUnlogged(projectId, startDate, endDate, hoursByTimesheet.keySet())
            };
        } catch (QueryException error) {
            throw new AuraHandledException('Could not read project timesheet data. Check your access or select a shorter date range.');
        }
    }

    // Timesheets that are not approved, with the person who has to act: the manager once submitted, else the employee.
    private static List<Map<String, Object>> getPending(Map<Id, Decimal> hoursByTimesheet) {
        List<Map<String, Object>> pending = new List<Map<String, Object>>();
        for (Timesheet__c sheet : [
            SELECT Status__c, Start_Date__c, End_Date__c, Employee__r.Name, Employee__r.Email__c,
                Manager__c, Manager__r.Name, Manager__r.Email
            FROM Timesheet__c
            WHERE Id IN :hoursByTimesheet.keySet() AND (Status__c = NULL OR Status__c != 'Approved')
            WITH USER_MODE
            ORDER BY Start_Date__c, Employee__r.Name
        ]) {
            Boolean submitted = sheet.Status__c == 'Submitted';
            pending.add(new Map<String, Object>{
                'id' => sheet.Id,
                'employeeName' => sheet.Employee__r?.Name,
                'startDate' => sheet.Start_Date__c,
                'endDate' => sheet.End_Date__c,
                'hours' => hoursByTimesheet.get(sheet.Id),
                'submitted' => submitted,
                'hasManager' => sheet.Manager__c != null,
                'contactName' => submitted ? sheet.Manager__r?.Name : sheet.Employee__r?.Name,
                'contactEmail' => submitted ? sheet.Manager__r?.Email : sheet.Employee__r?.Email__c
            });
        }
        return pending;
    }

    // Assigned employees with an open timesheet that has no hours on this project, or with no timesheet at all.
    // Assignments have no dates, so these people may no longer work on the project.
    private static List<Map<String, Object>> getUnlogged(
        Id projectId, Date startDate, Date endDate, Set<Id> timesheetsWithHours
    ) {
        Map<Id, Employee__c> withoutTimesheet = new Map<Id, Employee__c>();
        for (Project_Employee__c assignment : [
            SELECT Employee__c, Employee__r.Name, Employee__r.Email__c
            FROM Project_Employee__c
            WHERE Project__c = :projectId AND Employee__r.Active__c = TRUE
                AND (Employee__r.Hire_Date__c = NULL OR Employee__r.Hire_Date__c <= :endDate)
            WITH USER_MODE
            ORDER BY Employee__r.Name
        ]) {
            withoutTimesheet.put(assignment.Employee__c, assignment.Employee__r);
        }

        List<Map<String, Object>> unlogged = new List<Map<String, Object>>();
        for (Timesheet__c sheet : [
            SELECT Status__c, Start_Date__c, End_Date__c, Employee__c, Employee__r.Name, Employee__r.Email__c
            FROM Timesheet__c
            WHERE Employee__c IN :withoutTimesheet.keySet()
                AND Start_Date__c <= :endDate AND End_Date__c >= :startDate
            WITH USER_MODE
            ORDER BY Start_Date__c, Employee__r.Name
        ]) {
            withoutTimesheet.remove(sheet.Employee__c);
            if (sheet.Status__c != 'Submitted' && sheet.Status__c != 'Approved' && !timesheetsWithHours.contains(sheet.Id)) {
                unlogged.add(unloggedRow(sheet.Id, sheet.Employee__r, sheet.Start_Date__c, sheet.End_Date__c));
            }
        }
        for (Id employeeId : withoutTimesheet.keySet()) {
            unlogged.add(unloggedRow(employeeId, withoutTimesheet.get(employeeId), null, null));
        }
        return unlogged;
    }

    private static Map<String, Object> unloggedRow(Id rowId, Employee__c employee, Date startDate, Date endDate) {
        return new Map<String, Object>{
            'id' => rowId,
            'employeeName' => employee.Name,
            'contactEmail' => employee.Email__c,
            'startDate' => startDate,
            'endDate' => endDate
        };
    }
}
