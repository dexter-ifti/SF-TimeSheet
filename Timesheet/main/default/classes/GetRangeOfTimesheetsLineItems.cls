/**
 * @description Class to retrieve aggregated timesheet line items within a specified date range
 * @author Ayan
 */
public with sharing class GetRangeOfTimesheetsLineItems {
    
    /**
     * @description Retrieves attendance hours per date, project and billable flag for an employee within a date range.
     *              Matches on the timesheet's employee: the line item's own copy is only set on insert, so it is
     *              out of date when the timesheet's employee is set or changed later.
     * @param recID The ID of the employee record
     * @param startDate The start date of the range
     * @param endDate The end date of the range
     * @return List<AggregateResult> Aggregated timesheet line items data
     * @throws AuraHandledException if a timesheet in the range is not submitted or approved, insufficient permissions or other errors occur
     */
    @AuraEnabled
    public static List<AggregateResult> getTimesheetsLineItems(Id recID, Date startDate, Date endDate) {
        try {
            // Input validation
            if (recID == null) {
                throw new AuraHandledException('Employee ID cannot be null');
            }
            if (startDate == null || endDate == null) {
                throw new AuraHandledException('Start date and end date must be specified');
            }
            if (startDate > endDate) {
                throw new AuraHandledException('Start date cannot be after end date');
            }

            TimesheetDownloadGuard.assertRangeDownloadable(recID, startDate, endDate);

            return [
                SELECT 
                    Date__c workDate, 
                    Project__r.Name projectName, 
                    Billable__c billable, 
                    SUM(Duration__c) duration 
                FROM Timesheet_Line_Item__c 
                WHERE 
                    Timesheet__r.Employee__c = :recID 
                    AND Type__c = 'Attendance' 
                    AND Date__c >= :startDate 
                    AND Date__c <= :endDate
                WITH SECURITY_ENFORCED
                GROUP BY 
                    Date__c, 
                    Project__c, 
                    Project__r.Name, 
                    Billable__c 
                ORDER BY 
                    Date__c, 
                    Project__r.Name
            ];
        } catch (AuraHandledException e) {
            throw e;
        } catch (Exception e) {
            throw new AuraHandledException(e.getMessage());
        }
    }
}