/** Reconcile the last persisted approval with an asynchronously refreshed list. */
export type ApprovalState={id:string;status:string;updated_at:string;approved_first_by:string|null;approved_second_by:string|null;approval_policy_one:string|null;approval_policy_two:string|null;forward_attempted_at:string|null;forwarded_at:string|null;forward_error:string|null};
export const APPROVAL_STATE_FIELDS='id,status,updated_at,approved_first_by,approved_second_by,approval_policy_one,approval_policy_two,forward_attempted_at,forwarded_at,forward_error';
export function mergeApprovalState<T extends ApprovalState>(row:T,saved:ApprovalState|undefined):T{
 if(!saved||saved.id!==row.id)return row;
 const serverTime=Date.parse(row.updated_at),savedTime=Date.parse(saved.updated_at);
 // A newer server state may contain a correction or rejection, including a reset of an earlier approval.
 if(Number.isFinite(serverTime)&&serverTime>=savedTime)return row;
 return {...row,...saved};
}
export function hasOwnApproval(row:Pick<ApprovalState,'approved_first_by'|'approved_second_by'>,userId:string){
 return Boolean(userId&&(row.approved_first_by===userId||row.approved_second_by===userId));
}
