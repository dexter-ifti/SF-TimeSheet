@IsTest
private class TimesheetDownloadGuardTest {
    private static final Date DAY = Date.newInstance(2026, 12, 21);

    @IsTest
    static void singleTimesheetNeedsSubmittedOrApproved() {
        System.runAs(createAdmin()) {
            Timesheet__c timesheet = createTimesheets(1)[0];
            for (String status : new List<String>{ 'New', null }) {
                update new Timesheet__c(Id = timesheet.Id, Status__c = status);
                String message;
                try {
                    GetTimesheet.getTimesheetRecords(timesheet.Id);
                } catch (AuraHandledException e) {
                    message = e.getMessage();
                }
                Assert.areEqual('This timesheet can be downloaded only after it is submitted or approved.', message,
                    'Status ' + status);
            }
            for (String status : new List<String>{ 'Submitted', 'Approved' }) {
                update new Timesheet__c(Id = timesheet.Id, Status__c = status);
                Assert.areEqual(timesheet.Id, GetTimesheet.getTimesheetRecords(timesheet.Id).Id, 'Status ' + status);
            }
        }
    }

    @IsTest
    static void rangeNeedsEveryTimesheetSubmittedOrApproved() {
        System.runAs(createAdmin()) {
            List<Timesheet__c> timesheets = createTimesheets(2);
            Id employeeId = timesheets[0].Employee__c;
            Id projectId = [SELECT Id FROM Project__c WHERE Name = 'Guard Project'].Id;
            Date lastDay = DAY.addDays(13);

            update new Timesheet__c(Id = timesheets[0].Id, Status__c = 'Approved');
            for (String status : new List<String>{ 'New', null }) {
                update new Timesheet__c(Id = timesheets[1].Id, Status__c = status);
                for (String message : new List<String>{
                    employeeError(employeeId, DAY, lastDay), projectError(projectId, DAY, lastDay)
                }) {
                    Assert.isNotNull(message, 'Status ' + status + ' should block the download');
                    Assert.isTrue(message.contains('Amy (2026-12-28 to 2027-01-03)'), message);
                    Assert.isFalse(message.contains('2026-12-21'), 'The approved week is not named: ' + message);
                }
            }
            Assert.isNull(employeeError(employeeId, DAY, DAY), 'A new timesheet outside the range does not block');
            Assert.isNull(projectError(projectId, DAY, DAY), 'A new timesheet outside the range does not block');

            update new Timesheet__c(Id = timesheets[1].Id, Status__c = 'Submitted');
            Assert.isNull(employeeError(employeeId, DAY, lastDay), 'Submitted and approved can be downloaded');
            Assert.isNull(projectError(projectId, DAY, lastDay), 'Submitted and approved can be downloaded');
        }
    }

    @IsTest
    static void longListIsShortened() {
        System.runAs(createAdmin()) {
            List<Timesheet__c> timesheets = createTimesheets(6);
            String message = employeeError(timesheets[0].Employee__c, DAY, DAY.addDays(41));
            Assert.isTrue(message.endsWith(', and more.'), message);
            Assert.areEqual(5, message.countMatches('Amy ('), message);
        }
    }

    private static String employeeError(Id employeeId, Date startDate, Date endDate) {
        try {
            GetRangeOfTimesheetsLineItems.getTimesheetsLineItems(employeeId, startDate, endDate);
            return null;
        } catch (AuraHandledException e) {
            return e.getMessage();
        }
    }

    private static String projectError(Id projectId, Date startDate, Date endDate) {
        try {
            ProjectTimesheetExportController.getProjectTimesheet(projectId, startDate, endDate);
            return null;
        } catch (AuraHandledException e) {
            return e.getMessage();
        }
    }

    // One week each, starting at DAY, with one attendance row on the first day.
    private static List<Timesheet__c> createTimesheets(Integer weeks) {
        Employee__c amy = new Employee__c(Name = 'Amy', Employment_Type__c = 'Full Time');
        insert amy;
        Project__c project = new Project__c(Name = 'Guard Project', Active__c = true, Billable__c = 'Yes');
        insert project;
        List<Timesheet__c> timesheets = new List<Timesheet__c>();
        for (Integer i = 0; i < weeks; i++) {
            Date start = DAY.addDays(7 * i);
            timesheets.add(new Timesheet__c(Employee__c = amy.Id, Start_Date__c = start, End_Date__c = start.addDays(6)));
        }
        insert timesheets;
        List<Timesheet_Line_Item__c> items = new List<Timesheet_Line_Item__c>();
        for (Timesheet__c timesheet : timesheets) {
            items.add(new Timesheet_Line_Item__c(
                Timesheet__c = timesheet.Id, Project__c = project.Id, Type__c = 'Attendance',
                Date__c = timesheet.Start_Date__c, Duration__c = 8, Activity__c = 'Testing'
            ));
        }
        insert items;
        return timesheets;
    }

    private static User createAdmin() {
        Profile admin = [SELECT Id FROM Profile WHERE Name = 'System Administrator' LIMIT 1];
        User u = new User(
            ProfileId = admin.Id,
            LastName = 'Guard Tester',
            Alias = 'guardtst',
            Username = 'download-guard-' + UserInfo.getOrganizationId() + DateTime.now().getTime() + '@example.test',
            Email = 'download-guard@example.test',
            TimeZoneSidKey = 'America/New_York',
            LocaleSidKey = 'en_US',
            EmailEncodingKey = 'UTF-8',
            LanguageLocaleKey = 'en_US'
        );
        insert u;
        PermissionSet access = [SELECT Id FROM PermissionSet WHERE Name = 'Timesheet_HR_Admin' LIMIT 1];
        insert new PermissionSetAssignment(AssigneeId = u.Id, PermissionSetId = access.Id);
        return u;
    }
}
