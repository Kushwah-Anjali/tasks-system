import api from "./api";
export interface ExpenseInput {expenseDate:string;workDescription:string;kilometres:string;fuelAmount:string;otherAmount:string;otherExplanation:string}
export interface ExpenseReceipt {id:number;kind:"legacy"|"r2";contentType:string;byteLength:number;label:string}
export interface ExpenseReceiptKeepRef {id:number;kind:"legacy"|"r2"}
export interface ExpenseRow {id:number;submitted_by_user_id?:number;submitter_name?:string;team_reviewer_name?:string|null;team_reviewer_can_review?:boolean|number;expense_date:string;work_description:string;kilometres:string|number;fuel_amount:string|number;other_amount:string|number;other_explanation:string|null;status:string;review_stage:string;current_version:number;routing_reason:string|null;total_amount:string|number;receipt_id:number|null;receipt_count?:number;submitted_at:string}
export interface ExpenseDetail extends ExpenseRow {versions:Array<{version_number:number;actor_user_id:number;submitted_at:string;work_description:string;kilometres:string|number;fuel_amount:string|number;other_amount:string|number;other_explanation:string|null;receipts:ExpenseReceipt[]}>;events:Array<{id:number;actor_name:string;action:string;to_status:string;version_number:number;reason:string|null;created_at:string}>;receipt:{id:number;original_name:string}|null;receipts:ExpenseReceipt[]}
export type ExpenseHistoryScope="mine"|"team"|"company";
export interface ExpensePerson {user_id:number;full_name:string}
export interface ExpenseMonthlySummary {month:string;personId:number|null;personName:string;recordCount:number;fuelAmount:number;otherAmount:number;totalCompanyExpense:number;kilometres:number;statusCounts:Record<"approved"|"recorded"|"awaiting_team_review"|"awaiting_final_approval"|"returned",number>}
export interface ExpenseMonthlySummaryQuery {scope:ExpenseHistoryScope;month:string;personId?:number;search?:string;status?:string;expenseDate?:string}
export interface ExpenseMonthlyHistory {expenses:ExpenseRow[];calendarDates:string[];summary:ExpenseMonthlySummary}
const expenseFormData=(input:ExpenseInput,files:File[],keepReceipts:ExpenseReceiptKeepRef[]=[]):FormData=>{const form=new FormData();for(const [key,value] of Object.entries(input))form.append(key,value);for(const file of files)form.append("receipts",file,file.name);if(keepReceipts.length)form.append("keepReceipts",JSON.stringify(keepReceipts));return form;};
export const submitExpense=async(input:ExpenseInput,files:File[]=[],onProgress?:(value:number)=>void)=> (await api.post("/expenses",expenseFormData(input,files),{headers:{"Content-Type":"multipart/form-data"},onUploadProgress:event=>{if(event.total&&onProgress)onProgress(Math.min(100,Math.round(event.loaded*100/event.total)));}})).data;
export const resubmitExpense=async(id:number,input:ExpenseInput,files:File[]=[],keepReceipts:ExpenseReceiptKeepRef[]=[],onProgress?:(value:number)=>void)=> (await api.post(`/expenses/${id}/resubmit`,expenseFormData(input,files,keepReceipts),{headers:{"Content-Type":"multipart/form-data"},onUploadProgress:event=>{if(event.total&&onProgress)onProgress(Math.min(100,Math.round(event.loaded*100/event.total)));}})).data;
export const getMyExpenses=async()=> (await api.get<{expenses:ExpenseRow[]}>("/expenses/mine")).data.expenses;
export const getExpenseQueue=async()=> (await api.get<{expenses:ExpenseRow[]}>("/expenses/review-queue")).data.expenses;
export const getTeamExpenses=async()=> (await api.get<{expenses:ExpenseRow[]}>("/expenses/team")).data.expenses;
export const getExpenseTeamMembers=async()=> (await api.get<{members:ExpensePerson[]}>("/expenses/team-members")).data.members;
export const getExpenseMonthlyHistory=async(query:ExpenseMonthlySummaryQuery)=> (await api.get<ExpenseMonthlyHistory>("/expenses/monthly-history",{params:query})).data;
export const getReviewerPermissionAlerts=async()=> (await api.get<{expenses:ExpenseRow[]}>("/expenses/reviewer-permission-alerts")).data.expenses;
export const getExpense=async(id:number)=> (await api.get<{expense:ExpenseDetail}>(`/expenses/${id}`)).data.expense;
export const reviewExpense=async(id:number,action:"approve"|"return",reason?:string)=> (await api.post(`/expenses/${id}/review`,{action,reason})).data;
export const deleteExpense=async(id:number)=> (await api.delete(`/expenses/${id}`)).data;
export const expenseReceiptUrl=(id:number)=>`/api/expenses/receipts/${id}`;
export const getExpenseReceiptBlob=async(receipt:ExpenseReceipt)=>{const url=receipt.kind==="legacy"?`/expenses/receipts/${receipt.id}`:`/expenses/receipt-attachments/${receipt.id}/content`;return (await api.get<Blob>(url,{responseType:"blob"})).data;};
