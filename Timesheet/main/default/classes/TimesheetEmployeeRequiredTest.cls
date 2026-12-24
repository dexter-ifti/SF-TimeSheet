/**
 * @description Covers the Employee_Required validation rule on Timesheet__c.
 */
@IsTest
private class TimesheetEmployeeRequiredTest {
    private static final String MESSAGE = 'Select the employee this timesheet belongs to.';

    @IsTest
    static void refusesNewTimesheetWithoutEmployee() {
        Database.SaveResult result = Database.insert(timesheet(null), false);

        Assert.isFalse(result.isSuccess(), 'A timesheet needs an employee');
        Assert.areEqual(MESSAGE, result.getErrors()[0].getMessage());
    }

    @IsTest
    static void refusesClearingButAllowsChangingTheEmployee() {
        Employee__c first = employee('First');
        Employee__c second = employee('Second');
        insert new List<Employee__c>{ first, second };
        Timesheet__c sheet = timesheet(first.Id);
        insert sheet;

        Database.SaveResult cleared = Database.update(new Timesheet__c(Id = sheet.Id, Employee__c = null), false);
        Assert.isFalse(cleared.isSuccess(), 'The employee cannot be cleared');
        Assert.areEqual(MESSAGE, cleared.getErrors()[0].getMessage());

        update new Timesheet__c(Id = sheet.Id, Employee__c = second.Id);
        Assert.areEqual(second.Id, [SELECT Employee__c FROM Timesheet__c WHERE Id = :sheet.Id].Employee__c);
    }

    @IsTest
    static void deletedEmployeeLeavesAnEditableTimesheet() {
        Employee__c leaver = employee('Leaver');
        insert leaver;
        Timesheet__c sheet = timesheet(leaver.Id);
        insert sheet;

        delete leaver;
        Assert.isNull([SELECT Employee__c FROM Timesheet__c WHERE Id = :sheet.Id].Employee__c, 'Deleting blanks the lookup');

        update new Timesheet__c(Id = sheet.Id, Name = 'Renamed');
        Assert.areEqual('Renamed', [SELECT Name FROM Timesheet__c WHERE Id = :sheet.Id].Name, 'Already blank records stay editable');
    }

    private static Employee__c employee(String name) {
        return new Employee__c(Name = name, Employment_Type__c = 'Full Time');
    }

    private static Timesheet__c timesheet(Id employeeId) {
        return new Timesheet__c(
            Name = 'Employee required test', Employee__c = employeeId,
            Start_Date__c = Date.today(), End_Date__c = Date.today().addDays(6)
        );
    }
}
