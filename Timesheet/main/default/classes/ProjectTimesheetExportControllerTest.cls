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
                new Timesheet__c(Id = amyTimesheet.Id, Status__c = 'Approved'),
                new Timesheet__c(Id = samTimesheet.Id, Status__c = 'Approved')
            };

            Test.startTest();
            Map<String, Object> result = ProjectTimesheetExportController.getProjectTimesheet(project.Id, firstDay, lastDay, false);
            Map<String, Object> emptyResult = ProjectTimesheetExportController.getProjectTimesheet(
                project.Id, firstDay.addDays(3), firstDay.addDays(3), false
            );
            Test.stopTest();

            List<AggregateResult> rows = (List<AggregateResult>) result.get('rows');
            Assert.areEqual('Project A', result.get('projectName'));
            Assert.areEqual(3, rows.size(), 'Expected one row per employee and date.');
            Assert.areEqual(firstDay, rows[0].get('workDate'));
            Assert.areEqual('Amy', rows[0].get('employeeName'));
            Assert.areEqual(amy.Id, rows[0].get('employeeId'), 'The PDF groups its employee pages by this Id.');
            Assert.areEqual(3.0, rows[0].get('hours'), 'Sum both activities and exclude Project B.');
            Assert.areEqual('Sam', rows[1].get('employeeName'));
            Assert.areEqual(2.0, rows[1].get('hours'));
            Assert.areEqual(lastDay, rows[2].get('workDate'));
            Assert.areEqual(9.0, result.get('totalHours'));
            Assert.areEqual(5.0, result.get('billableHours'), 'Use the billable flag recorded on each line item.');
            Assert.areEqual(0, ((List<AggregateResult>) emptyResult.get('rows')).size());
            Assert.areEqual(0.0, emptyResult.get('billableHours'));
            Assert.areEqual(0, ((List<Map<String, Object>>) result.get('pending')).size(), 'Approved timesheets are not pending');
        }
    }

    @IsTest
    static void downloadWaitsForApprovalAndNamesWhoHasToAct() {
        User exporter = createExporter();
        System.runAs(exporter) {
            Date day = Date.newInstance(2026, 12, 21);
            Project__c project = new Project__c(Name = 'Pending Project', Active__c = true, Billable__c = 'Yes');
            insert project;
            Employee__c amy = new Employee__c(Name = 'Amy', Employment_Type__c = 'Full Time', Email__c = 'amy@example.test');
            Employee__c sam = new Employee__c(Name = 'Sam', Employment_Type__c = 'Full Time', Email__c = 'sam@example.test');
            Employee__c zoe = new Employee__c(Name = 'Zoe', Employment_Type__c = 'Full Time', Email__c = 'zoe@example.test');
            insert new List<Employee__c>{ amy, sam, zoe };
            Timesheet__c notSubmitted = new Timesheet__c(
                Employee__c = amy.Id, Start_Date__c = day, End_Date__c = day.addDays(6), Manager__c = exporter.Id
            );
            Timesheet__c submitted = new Timesheet__c(
                Employee__c = sam.Id, Start_Date__c = day, End_Date__c = day.addDays(6), Manager__c = exporter.Id
            );
            Timesheet__c noManager = new Timesheet__c(
                Employee__c = zoe.Id, Start_Date__c = day, End_Date__c = day.addDays(6)
            );
            insert new List<Timesheet__c>{ notSubmitted, submitted, noManager };
            insert new List<Timesheet_Line_Item__c>{
                attendance(notSubmitted.Id, project.Id, day, 3, 'Testing'),
                attendance(submitted.Id, project.Id, day, 4, 'Testing'),
                attendance(noManager.Id, project.Id, day, 5, 'Testing')
            };
            update new List<Timesheet__c>{
                new Timesheet__c(Id = submitted.Id, Status__c = 'Submitted'),
                new Timesheet__c(Id = noManager.Id, Status__c = 'Submitted')
            };

            Map<String, Object> download = ProjectTimesheetExportController.getProjectTimesheet(project.Id, day, day, false);
            Map<String, Object> preview = ProjectTimesheetExportController.getProjectTimesheet(project.Id, day, day, true);

            Assert.areEqual(0, ((List<AggregateResult>) download.get('rows')).size(), 'No hours until all are approved');
            Assert.areEqual(0.0, download.get('totalHours'));
            Assert.areEqual(3, ((List<AggregateResult>) preview.get('rows')).size(), 'The preview shows all logged hours');
            Assert.areEqual(12.0, preview.get('totalHours'));

            List<Map<String, Object>> pending = (List<Map<String, Object>>) download.get('pending');
            Assert.areEqual(3, pending.size());
            Assert.areEqual(3, ((List<Map<String, Object>>) preview.get('pending')).size(), 'The preview is a draft');
            Assert.areEqual('Amy', pending[0].get('employeeName'));
            Assert.areEqual(3.0, pending[0].get('hours'));
            Assert.areEqual(false, pending[0].get('submitted'));
            Assert.areEqual('amy@example.test', pending[0].get('contactEmail'), 'Not submitted: contact the employee');
            Assert.areEqual('Sam', pending[1].get('employeeName'));
            Assert.areEqual(true, pending[1].get('submitted'));
            Assert.areEqual('Export Tester', pending[1].get('contactName'), 'Submitted: contact the manager');
            Assert.areEqual('project-export@example.test', pending[1].get('contactEmail'));
            Assert.areEqual(false, pending[2].get('hasManager'));
            Assert.isNull(pending[2].get('contactEmail'));

            update new List<Timesheet__c>{
                new Timesheet__c(Id = notSubmitted.Id, Status__c = 'Approved'),
                new Timesheet__c(Id = submitted.Id, Status__c = 'Approved'),
                new Timesheet__c(Id = noManager.Id, Status__c = 'Approved')
            };
            download = ProjectTimesheetExportController.getProjectTimesheet(project.Id, day, day, false);
            Assert.areEqual(12.0, download.get('totalHours'), 'Everything approved can be downloaded');
            Assert.areEqual(0, ((List<Map<String, Object>>) download.get('pending')).size());
        }
    }

    @IsTest
    static void assignedEmployeesWithoutHoursOnlyWarn() {
        System.runAs(createExporter()) {
            Date day = Date.newInstance(2026, 12, 21);
            Project__c project = new Project__c(Name = 'Assigned Project', Active__c = true, Billable__c = 'Yes');
            insert project;
            List<Employee__c> employees = new List<Employee__c>();
            for (String name : new List<String>{ 'Logged', 'Open', 'Submitted', 'Missing', 'Future', 'Inactive' }) {
                employees.add(new Employee__c(
                    Name = name, Employment_Type__c = 'Full Time', Email__c = name.toLowerCase() + '@example.test',
                    Active__c = name != 'Inactive', Hire_Date__c = name == 'Future' ? day.addDays(30) : null
                ));
            }
            insert employees;
            List<Project_Employee__c> assignments = new List<Project_Employee__c>();
            for (Employee__c employee : employees) {
                assignments.add(new Project_Employee__c(Project__c = project.Id, Employee__c = employee.Id));
            }
            insert assignments;
            List<Timesheet__c> timesheets = new List<Timesheet__c>();
            for (Integer i = 0; i < 3; i++) {
                timesheets.add(new Timesheet__c(
                    Employee__c = employees[i].Id, Start_Date__c = day, End_Date__c = day.addDays(6)
                ));
            }
            insert timesheets;
            insert attendance(timesheets[0].Id, project.Id, day, 8, 'Testing');
            update new List<Timesheet__c>{
                new Timesheet__c(Id = timesheets[0].Id, Status__c = 'Approved'),
                new Timesheet__c(Id = timesheets[2].Id, Status__c = 'Submitted')
            };

            Map<String, Object> result = ProjectTimesheetExportController.getProjectTimesheet(project.Id, day, day, false);

            Assert.areEqual(8.0, result.get('totalHours'), 'A warning does not block the download');
            List<Map<String, Object>> unlogged = (List<Map<String, Object>>) result.get('unlogged');
            Assert.areEqual(2, unlogged.size(), String.valueOf(unlogged));
            Assert.areEqual('Open', unlogged[0].get('employeeName'));
            Assert.areEqual(day, unlogged[0].get('startDate'));
            Assert.areEqual('Missing', unlogged[1].get('employeeName'));
            Assert.areEqual('missing@example.test', unlogged[1].get('contactEmail'));
            Assert.isNull(unlogged[1].get('startDate'), 'No timesheet');
        }
    }

    @IsTest
    static void rejectsReversedDateRange() {
        Project__c project = new Project__c(Name = 'Project with invalid export dates', Active__c = true, Billable__c = 'No');
        insert project;

        try {
            ProjectTimesheetExportController.getProjectTimesheet(project.Id, Date.today(), Date.today().addDays(-1), false);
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
