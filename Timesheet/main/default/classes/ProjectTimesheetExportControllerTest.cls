@IsTest
private class ProjectTimesheetExportControllerTest {
    @IsTest
    static void exportsOnlySelectedProjectAndDates() {
        User exporter = createExporter();
        System.runAs(exporter) {
            Project__c project = new Project__c(Name = 'Project A', Active__c = true, Billable__c = 'Yes');
            Project__c otherProject = new Project__c(Name = 'Project B', Active__c = true, Billable__c = 'Yes');
            insert new List<Project__c>{ project, otherProject };

            Employee__c amy = new Employee__c(Name = 'Amy', Employment_Type__c = 'Full Time');
            Employee__c sam = new Employee__c(Name = 'Sam', Employment_Type__c = 'Full Time');
            insert new List<Employee__c>{ amy, sam };

            Date firstDay = Date.today();
            Date lastDay = firstDay.addDays(1);
            Date outsideRange = firstDay.addDays(2);
            Timesheet__c amyTimesheet = new Timesheet__c(
                Employee__c = amy.Id, Start_Date__c = firstDay, End_Date__c = firstDay.addDays(6)
            );
            Timesheet__c samTimesheet = new Timesheet__c(
                Employee__c = sam.Id, Start_Date__c = firstDay, End_Date__c = firstDay.addDays(6)
            );
            insert new List<Timesheet__c>{ amyTimesheet, samTimesheet };

            insert new List<Timesheet_Line_Item__c>{
                attendance(amyTimesheet.Id, project.Id, firstDay, 1.25, 'Testing'),
                attendance(amyTimesheet.Id, project.Id, firstDay, 1.75, 'Meeting'),
                attendance(amyTimesheet.Id, otherProject.Id, firstDay, 5, 'Testing'),
                attendance(samTimesheet.Id, project.Id, firstDay, 2, 'Testing'),
                attendance(amyTimesheet.Id, project.Id, outsideRange, 6, 'Testing')
            };
            project.Billable__c = 'No';
            update project;
            insert attendance(amyTimesheet.Id, project.Id, lastDay, 4, 'Testing');
            update new List<Timesheet__c>{
                new Timesheet__c(Id = amyTimesheet.Id, Status__c = 'Submitted'),
                new Timesheet__c(Id = samTimesheet.Id, Status__c = 'Approved')
            };

            Test.startTest();
            Map<String, Object> result = ProjectTimesheetExportController.getProjectTimesheet(project.Id, firstDay, lastDay);
            Map<String, Object> emptyResult = ProjectTimesheetExportController.getProjectTimesheet(
                project.Id, firstDay.addDays(3), firstDay.addDays(3)
            );
            Test.stopTest();

            List<AggregateResult> rows = (List<AggregateResult>) result.get('rows');
            Assert.areEqual('Project A', result.get('projectName'));
            Assert.areEqual(3, rows.size(), 'Expected one row per employee and date.');
            Assert.areEqual(firstDay, rows[0].get('workDate'));
            Assert.areEqual('Amy', rows[0].get('employeeName'));
            Assert.areEqual(3.0, rows[0].get('hours'), 'Sum both activities and exclude Project B.');
            Assert.areEqual('Sam', rows[1].get('employeeName'));
            Assert.areEqual(2.0, rows[1].get('hours'));
            Assert.areEqual(lastDay, rows[2].get('workDate'));
            Assert.areEqual(9.0, result.get('totalHours'));
            Assert.areEqual(5.0, result.get('billableHours'), 'Use the billable flag recorded on each line item.');
            Assert.areEqual(0, ((List<AggregateResult>) emptyResult.get('rows')).size());
            Assert.areEqual(0.0, emptyResult.get('billableHours'));
        }
    }

    @IsTest
    static void rejectsReversedDateRange() {
        Project__c project = new Project__c(Name = 'Project with invalid export dates', Active__c = true, Billable__c = 'No');
        insert project;

        try {
            ProjectTimesheetExportController.getProjectTimesheet(project.Id, Date.today(), Date.today().addDays(-1));
            Assert.fail('Expected the reversed date range to be rejected.');
        } catch (AuraHandledException expected) {
            // The exception message is passed to Lightning.
        }
    }

    private static Timesheet_Line_Item__c attendance(
        Id timesheetId, Id projectId, Date workDate, Decimal hours, String activity
    ) {
        return new Timesheet_Line_Item__c(
            Timesheet__c = timesheetId,
            Project__c = projectId,
            Date__c = workDate,
            Duration__c = hours,
            Type__c = 'Attendance',
            Activity__c = activity
        );
    }

    private static User createExporter() {
        Profile admin = [SELECT Id FROM Profile WHERE Name = 'System Administrator' LIMIT 1];
        String stamp = UserInfo.getOrganizationId() + String.valueOf(DateTime.now().getTime());
        User exporter = new User(
            ProfileId = admin.Id,
            LastName = 'Export Tester',
            Alias = 'exptest',
            Username = 'project-export-' + stamp + '@example.test',
            Email = 'project-export@example.test',
            TimeZoneSidKey = 'America/New_York',
            LocaleSidKey = 'en_US',
            EmailEncodingKey = 'UTF-8',
            LanguageLocaleKey = 'en_US'
        );
        insert exporter;
        PermissionSet access = [SELECT Id FROM PermissionSet WHERE Name = 'Timesheet_HR_Admin' LIMIT 1];
        insert new PermissionSetAssignment(AssigneeId = exporter.Id, PermissionSetId = access.Id);
        return exporter;
    }
}
