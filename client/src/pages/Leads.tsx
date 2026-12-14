import AppModal from "../components/ui/AppModal";
import { validateContactDateTime } from "../utils/contactScheduling";
import { leadStatusLabel } from "../utils/leadPresentation";
import { ArrowClockwise, CalendarBlank, UsersThree } from "@phosphor-icons/react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { flexRender, getCoreRowModel, getPaginationRowModel, getSortedRowModel, useReactTable, type ColumnDef, type SortingState } from "@tanstack/react-table";
import { Building2, CalendarDays, ChevronLeft, ChevronRight, Home, Plus, RotateCcw, Search } from "../components/ui/icons";
import LeadTableScroll from "../components/leads/LeadTableScroll";
import LeadTextPreview from "../components/leads/LeadTextPreview";
import { CaretUp, CaretDown } from "@phosphor-icons/react";
import DashboardLayout from "../components/layout/DashboardLayout";
import ExportExcelButton from "../components/ui/ExportExcelButton";
import { showResultDialog } from "../utils/resultDialog";
import { requestResultNavigation, resultDestinationForMutation } from "../utils/resultNavigation";
import { createLead, getLeadAssignees, getLeadSourceMembers, listLeads } from "../services/leadService";
import type { Assignee, CreateLeadInput, Lead, LeadListResponse, LeadStatus, LeadView, LeadSource, LeadSourceMember, LeadType, LeadListQuery } from "../types/lead";
import { LEAD_SOURCES, OTHER_SOURCE_DETAILS, LEAD_TYPES, LEAD_VIEWS } from "../types/lead";
import { ageTone, formatLeadAge, formatLeadDate, isValidIndianPhone, leadDateRange, leadTimestampCalendarDate, todayInKolkata } from "../utils/leadDates";
import { getCurrentUser } from "../utils/authStorage";
import { leadSourceText } from "../utils/leadSource";
import { readRouteListState, saveRouteListState } from "../utils/routeListState";

const PAGE_SIZES = [10, 25, 50];
const LEAD_TABLE_COLUMN_WIDTH = 190;
const leadCellStyle: React.CSSProperties = { width: LEAD_TABLE_COLUMN_WIDTH, minWidth: LEAD_TABLE_COLUMN_WIDTH, maxWidth: LEAD_TABLE_COLUMN_WIDTH };
const toneClass = { neutral: "bg-slate-100 text-slate-700", amber: "bg-amber-100 text-amber-900", red: "bg-red-100 text-red-800" };
const statusClass: Record<LeadStatus, string> = { Pending: "bg-blue-50 text-blue-800", "Follow-up": "bg-indigo-50 text-indigo-800", "On Hold": "bg-amber-50 text-amber-900", Final: "bg-emerald-50 text-emerald-800", Working: "bg-violet-50 text-violet-800", Completed: "bg-slate-100 text-slate-700", Cancelled: "bg-rose-50 text-rose-800" };
const fieldClass = "mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900";
const reviewAssignmentLink = (lead: Lead) => { const assignment = lead.assignments.find((item) => item.workStatus === "submitted"); return assignment ? `/leads/${lead.id}?reviewAssignmentId=${assignment.id}#review-update` : `/leads/${lead.id}#review-update`; };
const reviewScheduleLink = (lead: Lead) => { const event = lead.schedules.flatMap((schedule) => schedule.events).find((item) => !item.acknowledged && !item.reviewCloseReason && ["created", "changed", "outcome"].includes(item.type)); return `/leads/${lead.id}${event ? `?reviewScheduleId=${event.id}` : ""}#sales-follow-up-schedule`; };

const CUSTOMER_PHONE_ERROR = "Enter a valid 10-digit customer mobile number";
const REFERRER_PHONE_ERROR = "Enter a valid 10-digit referrer mobile number, or leave it blank";
const ALTERNATE_PHONE_ERROR = "Enter a valid 10-digit alternate mobile number, or leave it blank";
type PhoneField = "phone" | "referrerPhone" | "alternatePhone";
type PhoneErrors = Record<PhoneField, string>;
function phoneError(field: PhoneField) { return field === "phone" ? CUSTOMER_PHONE_ERROR : field === "referrerPhone" ? REFERRER_PHONE_ERROR : ALTERNATE_PHONE_ERROR; }
function validateEnteredPhone(value: string, field: PhoneField, primary: string) {
  if (!value && field !== "phone") return "";
  if (value.length === 10 && !isValidIndianPhone(value)) return phoneError(field);
  if (field === "alternatePhone" && value.length === 10 && value === primary) return "Alternate mobile number must differ from the customer phone.";
  return "";
}
function normalizeCustomerPhone(value: string) { const compact = value.trim().replace(/[ ()-]/g, ""); return /^(?:\+91|0091|91)[6-9][0-9]{9}$/.test(compact) ? compact.slice(-10) : compact; }
function changePhone(value: string, setValue: React.Dispatch<React.SetStateAction<string>>, field: PhoneField, primary: string, setPhoneErrors: React.Dispatch<React.SetStateAction<PhoneErrors>>) {
  if (field !== "referrerPhone") value = normalizeCustomerPhone(value);
  if (field !== "phone" && value.trim() === "") { setValue(""); setPhoneErrors((current) => ({ ...current, [field]: "" })); return; }
  if (/^[0-9]{0,10}$/.test(value)) {
    setValue(value);
    setPhoneErrors((current) => ({ ...current, [field]: validateEnteredPhone(value, field, primary) }));
  } else setPhoneErrors((current) => ({ ...current, [field]: phoneError(field) }));
}
function pastePhone(event: React.ClipboardEvent<HTMLInputElement>, current: string, setValue: React.Dispatch<React.SetStateAction<string>>, field: PhoneField, primary: string, setPhoneErrors: React.Dispatch<React.SetStateAction<PhoneErrors>>) {
  const rawPasted = event.clipboardData.getData("text");
  const pasted = field === "referrerPhone" ? rawPasted : normalizeCustomerPhone(rawPasted);
  if (field !== "phone" && current.trim() === "" && pasted.trim() === "") {
    event.preventDefault(); setValue(""); setPhoneErrors((errors) => ({ ...errors, [field]: "" })); return;
  }
  const input = event.currentTarget;
  const next = current.slice(0, input.selectionStart ?? current.length) + pasted + current.slice(input.selectionEnd ?? current.length);
  if (!/^[0-9]{1,10}$/.test(pasted) || !/^[0-9]{0,10}$/.test(next) || validateEnteredPhone(next, field, primary)) {
    event.preventDefault(); setPhoneErrors((current) => ({ ...current, [field]: validateEnteredPhone(next, field, primary) || phoneError(field) })); return;
  }
  event.preventDefault(); setValue(next); setPhoneErrors((current) => ({ ...current, [field]: validateEnteredPhone(next, field, primary) }));
}
export function CreateLeadDialog({ employeeMode = false, onClose, onCreated }: { employeeMode?: boolean; onClose: () => void; onCreated: (lead: Lead) => void }) {
  const [name, setName] = useState(""); const [phone, setPhone] = useState(""); const [alternatePhone, setAlternatePhone] = useState(""); const [address, setAddress] = useState("");
  const [source, setSource] = useState<LeadSource | "">(""); const [referredBy, setReferredBy] = useState(""); const [referrerPhone, setReferrerPhone] = useState("");
  const [sourceDetail, setSourceDetail] = useState(""); const [sourceTeamMemberId, setSourceTeamMemberId] = useState("");
  const [sourceMembers, setSourceMembers] = useState<LeadSourceMember[]>([]); const [sourceMembersLoading, setSourceMembersLoading] = useState(false); const [sourceMembersError, setSourceMembersError] = useState(""); const sourceMembersRequest = useRef(0);
  const [sourceErrors, setSourceErrors] = useState<{ referredBy: string; sourceDetail: string; sourceTeamMemberId: string }>({ referredBy: "", sourceDetail: "", sourceTeamMemberId: "" });
  const [leadType, setLeadType] = useState<LeadType | "">("");
  const [channelPartner, setChannelPartner] = useState(""); const [suryamitra, setSuryamitra] = useState("");
  const [scheduleFirst, setScheduleFirst] = useState(false); const [contactDate, setContactDate] = useState(""); const [contactTime, setContactTime] = useState(""); const [contactNote, setContactNote] = useState(""); const [remark, setRemark] = useState("");
  const [error, setError] = useState(""); const [saving, setSaving] = useState(false);
  const [duplicateMatches, setDuplicateMatches] = useState<{ leadId: number; leadReference: string; customerName: string; status: string; matchedNumbers: { number: string; field: string }[] }[]>([]);
  const savingRef = useRef(false);
  const createAttempt = useRef<{ payload: string; key: string } | null>(null);
  const [phoneErrors, setPhoneErrors] = useState<PhoneErrors>({ phone: "", alternatePhone: "", referrerPhone: "" });
  const phoneRef = useRef<HTMLInputElement>(null); const alternatePhoneRef = useRef<HTMLInputElement>(null); const referrerPhoneRef = useRef<HTMLInputElement>(null);
  const focusPhone = (field: PhoneField) => requestAnimationFrame(() => {
    const input = field === "phone" ? phoneRef.current : field === "alternatePhone" ? alternatePhoneRef.current : referrerPhoneRef.current;
    input?.scrollIntoView({ behavior: "smooth", block: "center" }); input?.focus({ preventScroll: true });
  });
  const loadSourceMembers = async () => {
    const request = ++sourceMembersRequest.current;
    setSourceMembersLoading(true); setSourceMembersError("");
    try {
      const members = await getLeadSourceMembers();
      if (request !== sourceMembersRequest.current) return;
      setSourceMembers(members);
      if (sourceTeamMemberId && !members.some((member) => String(member.id) === sourceTeamMemberId)) setSourceTeamMemberId("");
    } catch (cause) {
      if (request === sourceMembersRequest.current) setSourceMembersError(cause instanceof Error ? cause.message : "Unable to load active team members.");
    } finally {
      if (request === sourceMembersRequest.current) setSourceMembersLoading(false);
    }
  };
  const sourceMemberLabels = useMemo(() => {
    const nameCounts = new Map<string, number>();
    for (const member of sourceMembers) nameCounts.set(member.fullName, (nameCounts.get(member.fullName) || 0) + 1);
    return new Map(sourceMembers.map((member) => {
      const role = member.role === "manager" ? "Manager" : "Employee";
      const context = [role, member.department].filter(Boolean).join(" · ");
      const label = `${member.fullName} · ${context}${nameCounts.get(member.fullName)! > 1 ? ` · ${member.email}` : ""}`;
      return [member.id, label];
    }));
  }, [sourceMembers]);
  const changeLeadSource = (nextSource: LeadSource | "") => {
    setSource(nextSource); setReferredBy(""); setReferrerPhone(""); setChannelPartner(""); setSuryamitra(""); setSourceDetail(""); setSourceTeamMemberId("");
    setSourceErrors({ referredBy: "", sourceDetail: "", sourceTeamMemberId: "" });
    setPhoneErrors((current) => ({ ...current, referrerPhone: "" })); setError("");
    if (nextSource === "Team Member") void loadSourceMembers();
    else { sourceMembersRequest.current += 1; setSourceMembersLoading(false); }
  };
  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault(); if (savingRef.current) return;
    const submittedFrom = window.location.href;
    if (!name.trim()) { setError("Customer name is required."); return; }
    const normalizedReferrerPhone = referrerPhone.trim();
    const normalizedAlternatePhone = alternatePhone.trim();
    if (!isValidIndianPhone(phone)) { setPhoneErrors({ phone: CUSTOMER_PHONE_ERROR, alternatePhone: "", referrerPhone: "" }); focusPhone("phone"); return; }
    if (normalizedAlternatePhone && (!isValidIndianPhone(normalizedAlternatePhone) || normalizedAlternatePhone === phone)) { setPhoneErrors((current) => ({ ...current, alternatePhone: normalizedAlternatePhone === phone ? "Alternate mobile number must differ from the customer phone." : ALTERNATE_PHONE_ERROR })); focusPhone("alternatePhone"); return; }
    if ((source === "Referral" && (!normalizedReferrerPhone || phoneErrors.referrerPhone)) || (normalizedReferrerPhone && !isValidIndianPhone(normalizedReferrerPhone))) { setPhoneErrors({ phone: "", alternatePhone: "", referrerPhone: REFERRER_PHONE_ERROR }); focusPhone("referrerPhone"); return; }
    setPhoneErrors({ phone: "", alternatePhone: "", referrerPhone: "" });
    setSourceErrors({ referredBy: "", sourceDetail: "", sourceTeamMemberId: "" });
    if (source === "Referral" && !referredBy.trim()) { setSourceErrors((current) => ({ ...current, referredBy: "Referral name is required." })); setError("Complete the Referral details or clear Lead Source."); return; }
    if (source === "Other" && !sourceDetail) { setSourceErrors((current) => ({ ...current, sourceDetail: "Choose source details." })); setError("Complete the Other source details or clear Lead Source."); return; }
    if (source === "Team Member" && !sourceTeamMemberId) { setSourceErrors((current) => ({ ...current, sourceTeamMemberId: "Choose a team member." })); setError("Complete the Team Member source or clear Lead Source."); return; }
    if (!address.trim()) { setError("Address is required."); return; }
    if (!leadType) { setError("Choose a lead type."); return; }
    if (!remark.trim()) { setError("Initial remark is required."); return; }
    if (scheduleFirst) {
      const problem = validateContactDateTime(contactDate, contactTime);
      if (problem) { setError(problem); return; }
    }
    savingRef.current = true; setSaving(true); setError(""); setDuplicateMatches([]);
    try {
      const sourceFields = source === "Referral"
        ? { referredBy: referredBy.trim(), referrerPhone: normalizedReferrerPhone }
        : source === "Channel Sales"
          ? { channelPartner: channelPartner.trim(), suryamitra: suryamitra.trim() }
          : source === "Other"
            ? { sourceDetail }
            : source === "Team Member"
              ? { sourceTeamMemberId: Number(sourceTeamMemberId) }
              : {};
      const input: CreateLeadInput = { customerName: name.trim(), phone, alternatePhone: normalizedAlternatePhone, address: address.trim(), source: source || null, ...sourceFields, leadType, ...(!employeeMode ? { firstContact: scheduleFirst ? { date: contactDate, time: contactTime, note: contactNote.trim() } : null } : {}), initialRemark: remark.trim() };
      const payload = JSON.stringify(input);
      if (createAttempt.current?.payload !== payload) createAttempt.current = { payload, key: crypto.randomUUID() };
      const created = await createLead(input, createAttempt.current.key);
      if (window.location.href !== submittedFrom) return;
      onClose();
      const destination = employeeMode ? null : resultDestinationForMutation("post", "/leads");
      await showResultDialog({ icon: "success", title: "Lead created", message: "The lead was created successfully.", ...(destination ? { afterConfirm: () => requestResultNavigation(destination) } : {}) });
      if (window.location.href === submittedFrom) onCreated(created);
    } catch (cause) {
      const response = typeof cause === "object" && cause !== null && "response" in cause ? (cause as { response?: { data?: { code?: string; field?: string; message?: string; matches?: typeof duplicateMatches } } }).response?.data : undefined;
      if (response?.code === "CUSTOMER_MOBILE_DUPLICATE") { setDuplicateMatches(response.matches || []); setError(""); return; }
      if (response?.field === "phone" || response?.field === "referrerPhone" || response?.field === "alternatePhone") {
        const field = response.field;
        setPhoneErrors((current) => ({ ...current, [field]: response?.code === "CUSTOMER_MOBILE_DUPLICATE" ? "A lead with this mobile number already exists." : field === "alternatePhone" && normalizedAlternatePhone === phone ? "Alternate mobile number must differ from the customer phone." : phoneError(field) }));
        focusPhone(field);
      } else if (response?.field === "referredBy") { setSourceErrors((current) => ({ ...current, referredBy: response.message || "Referral name is required." })); setError("Complete the Referral details or clear Lead Source."); }
      else if (response?.field === "sourceDetail") { setSourceErrors((current) => ({ ...current, sourceDetail: response.message || "Choose source details." })); setError("Complete the Other source details or clear Lead Source."); }
      else if (response?.field === "sourceTeamMemberId") { setSourceErrors((current) => ({ ...current, sourceTeamMemberId: response.message || "Choose an active team member." })); setError(response.message || "Choose an active team member or clear Lead Source."); }
      else {
        const message = response?.message || (cause instanceof Error ? cause.message : "Unable to create the lead.");
        setError(message);
        await showResultDialog({ icon: "error", title: "Unable to create lead", message });
      }
    }
    finally { savingRef.current = false; setSaving(false); }
  };
  return <><AppModal open title="Create Lead" size="lg" onClose={() => { if (!savingRef.current) onClose(); }} closeOnBackdrop={!saving} closeDisabled={saving}>
    <form onSubmit={(event) => void submit(event)} className="space-y-4 p-5 sm:p-6"><div className="grid gap-4 sm:grid-cols-2">
      <label>Customer name <span className="text-red-600">*</span><input autoFocus required maxLength={100} value={name} onChange={(e) => setName(e.target.value)} className={fieldClass} /></label>
      <label htmlFor="lead-customer-phone">Customer phone <span className="text-red-600">*</span><input disabled={saving} ref={phoneRef} id="lead-customer-phone" type="tel" inputMode="numeric" maxLength={10} value={phone} aria-invalid={!!phoneErrors.phone} aria-describedby={phoneErrors.phone ? "lead-customer-phone-error" : undefined} onChange={(e) => { changePhone(e.target.value, setPhone, "phone", phone, setPhoneErrors); if (alternatePhone.length === 10) setPhoneErrors((current) => ({ ...current, alternatePhone: validateEnteredPhone(alternatePhone, "alternatePhone", e.target.value) })); }} onPaste={(e) => { const pasted = e.clipboardData.getData("text"); const next = phone.slice(0, e.currentTarget.selectionStart ?? phone.length) + pasted + phone.slice(e.currentTarget.selectionEnd ?? phone.length); pastePhone(e, phone, setPhone, "phone", phone, setPhoneErrors); if (alternatePhone.length === 10 && /^[0-9]{0,10}$/.test(next)) setPhoneErrors((current) => ({ ...current, alternatePhone: validateEnteredPhone(alternatePhone, "alternatePhone", next) })); }} className={fieldClass} placeholder="10-digit mobile number" />{phoneErrors.phone && <span id="lead-customer-phone-error" className="mt-1 block text-sm text-red-700">{phoneErrors.phone}</span>}</label>
      <label htmlFor="lead-alternate-phone">Alternate mobile number (optional)<input disabled={saving} ref={alternatePhoneRef} id="lead-alternate-phone" type="tel" inputMode="numeric" maxLength={10} value={alternatePhone} aria-invalid={!!phoneErrors.alternatePhone} aria-describedby={phoneErrors.alternatePhone ? "lead-alternate-phone-error" : undefined} onChange={(e) => changePhone(e.target.value, setAlternatePhone, "alternatePhone", phone, setPhoneErrors)} onPaste={(e) => pastePhone(e, alternatePhone, setAlternatePhone, "alternatePhone", phone, setPhoneErrors)} className={fieldClass} placeholder="10-digit mobile number" />{phoneErrors.alternatePhone && <span id="lead-alternate-phone-error" className="mt-1 block text-sm text-red-700">{phoneErrors.alternatePhone}</span>}</label>
      <label className="sm:col-span-2">Address <span className="text-red-600">*</span><textarea required maxLength={500} rows={2} value={address} onChange={(e) => setAddress(e.target.value)} className={`${fieldClass} resize-y`} /></label>
      <label>Lead Type <span className="text-red-600">*</span><select required value={leadType} onChange={(e) => setLeadType(e.target.value as LeadType | "")} className={fieldClass}><option value="">Select type</option>{LEAD_TYPES.map((item) => <option key={item} value={item}>{item}</option>)}</select></label>
      <label>Lead Source <span className="text-xs font-normal text-slate-500">(optional)</span><select value={source} onChange={(e) => changeLeadSource(e.target.value as LeadSource | "")} className={fieldClass}><option value="">Select source (optional)</option>{LEAD_SOURCES.filter((item) => !employeeMode || item !== "Team Member").map((item) => <option key={item} value={item}>{item}</option>)}</select></label>
      {source === "Referral" && <>
        <label>Referral Name <span className="text-red-600">*</span><input required maxLength={100} value={referredBy} aria-invalid={!!sourceErrors.referredBy} aria-describedby={sourceErrors.referredBy ? "lead-source-referral-name-error" : undefined} onChange={(e) => { setReferredBy(e.target.value); setSourceErrors((current) => ({ ...current, referredBy: "" })); setError(""); }} className={fieldClass} />{sourceErrors.referredBy && <span id="lead-source-referral-name-error" className="mt-1 block text-sm text-red-700">{sourceErrors.referredBy}</span>}</label>
        <label htmlFor="lead-referrer-phone">Referral Mobile Number <span className="text-red-600">*</span><input ref={referrerPhoneRef} id="lead-referrer-phone" type="tel" inputMode="numeric" required maxLength={10} value={referrerPhone} aria-invalid={!!phoneErrors.referrerPhone} aria-describedby={phoneErrors.referrerPhone ? "lead-referrer-phone-error" : undefined} onChange={(e) => changePhone(e.target.value, setReferrerPhone, "referrerPhone", phone, setPhoneErrors)} onPaste={(e) => pastePhone(e, referrerPhone, setReferrerPhone, "referrerPhone", phone, setPhoneErrors)} className={fieldClass} placeholder="10-digit mobile number" />{phoneErrors.referrerPhone && <span id="lead-referrer-phone-error" className="mt-1 block text-sm text-red-700">{phoneErrors.referrerPhone}</span>}</label>
      </>}
      {source === "Channel Sales" && <>
        <label>CP (Channel Partner) <span className="text-xs font-normal text-slate-500">(optional)</span><input maxLength={160} value={channelPartner} onChange={(e) => setChannelPartner(e.target.value)} className={fieldClass} /></label>
        <label>SM (Suryamitra) <span className="text-xs font-normal text-slate-500">(optional)</span><input maxLength={160} value={suryamitra} onChange={(e) => setSuryamitra(e.target.value)} className={fieldClass} /></label>
      </>}

      {!employeeMode && source === "Team Member" && <label className="sm:col-span-2"><span className="inline-flex items-center gap-1"><UsersThree size={16} aria-hidden="true" />Team Member <span className="text-red-600">*</span></span><select required value={sourceTeamMemberId} aria-invalid={!!sourceErrors.sourceTeamMemberId} aria-describedby={sourceErrors.sourceTeamMemberId ? "lead-source-member-error" : undefined} disabled={sourceMembersLoading || !!sourceMembersError || sourceMembers.length === 0} onChange={(e) => { setSourceTeamMemberId(e.target.value); setSourceErrors((current) => ({ ...current, sourceTeamMemberId: "" })); setError(""); }} className={fieldClass}><option value="">{sourceMembersLoading ? "Loading team members…" : sourceMembersError ? "Team members unavailable" : "Select a team member"}</option>{sourceMembers.map((member) => <option key={member.id} value={member.id}>{sourceMemberLabels.get(member.id)}</option>)}</select>{sourceMembersError ? <span className="mt-1 flex flex-wrap items-center gap-2 text-xs text-red-700" role="alert">{sourceMembersError}<button type="button" onClick={() => void loadSourceMembers()} className="inline-flex min-h-9 items-center gap-1 rounded border border-red-300 px-2 font-semibold"><ArrowClockwise size={14} aria-hidden="true" />Retry</button></span> : sourceMembersLoading ? <span className="mt-1 block text-xs text-slate-500" role="status">Loading active employees and managers…</span> : sourceMembers.length === 0 ? <span className="mt-1 flex flex-wrap items-center gap-2 text-xs text-amber-800" role="status">No active team members are available.<button type="button" onClick={() => void loadSourceMembers()} className="inline-flex min-h-9 items-center gap-1 rounded border border-amber-300 px-2 font-semibold"><ArrowClockwise size={14} aria-hidden="true" />Retry</button></span> : <span className="mt-1 block text-xs text-slate-500">Selecting a source does not assign the lead.</span>}{sourceErrors.sourceTeamMemberId && <span id="lead-source-member-error" className="mt-1 block text-sm text-red-700">{sourceErrors.sourceTeamMemberId}</span>}</label>}
      {source === "Other" && <label>Source Details <span className="text-red-600">*</span><select required value={sourceDetail} aria-invalid={!!sourceErrors.sourceDetail} aria-describedby={sourceErrors.sourceDetail ? "lead-source-detail-error" : undefined} onChange={(e) => { setSourceDetail(e.target.value); setSourceErrors((current) => ({ ...current, sourceDetail: "" })); setError(""); }} className={fieldClass}><option value="">Select details</option>{OTHER_SOURCE_DETAILS.map((item) => <option key={item} value={item}>{item}</option>)}</select>{sourceErrors.sourceDetail && <span id="lead-source-detail-error" className="mt-1 block text-sm text-red-700">{sourceErrors.sourceDetail}</span>}</label>}
      <div><span className="block text-sm font-semibold text-slate-700">Initial department</span><p className={`${fieldClass} bg-slate-50 text-slate-600`}>Sales</p></div>
      {!employeeMode && (<div className="sm:col-span-2 rounded-lg border border-slate-200 p-3"><label className="flex items-center gap-2 text-sm font-semibold"><input type="checkbox" checked={scheduleFirst} onChange={(event) => setScheduleFirst(event.target.checked)} /><CalendarBlank size={17} aria-hidden="true" />Schedule first contact <span className="font-normal text-slate-500">(optional)</span></label>{scheduleFirst && <div className="mt-3 grid gap-3 sm:grid-cols-2"><label>Scheduled date<input type="date" required min={todayInKolkata()} value={contactDate} onChange={(event) => setContactDate(event.target.value)} className={fieldClass} /></label><label>Time (optional)<input type="time" value={contactTime} onChange={(event) => setContactTime(event.target.value)} className={fieldClass} /></label><label>Short note (optional)<input maxLength={500} value={contactNote} onChange={(event) => setContactNote(event.target.value)} className={fieldClass} /></label><p className="text-xs text-slate-500 sm:col-span-2">The communication method will be selected by the assigned Sales employee. Dates and times use Asia/Kolkata.</p></div>}</div>)}
      <label className="sm:col-span-2">Initial remark <span className="text-red-600">*</span><textarea required maxLength={1000} rows={3} value={remark} onChange={(e) => setRemark(e.target.value)} className={`${fieldClass} resize-y`} /></label>
    </div>

    {error && <p role="alert" className="text-sm font-medium text-red-700">{error}</p>}
    <div className="flex flex-col-reverse gap-2 border-t border-slate-100 pt-4 sm:flex-row sm:justify-end"><button type="button" disabled={saving} onClick={onClose} className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold">Cancel</button><button type="submit" disabled={saving} className="rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-60">{saving ? "Creating…" : "Create Lead"}</button></div></form>
  </AppModal>{duplicateMatches.length > 0 && <AppModal open role="alertdialog" title="Possible duplicate lead" onClose={() => setDuplicateMatches([])} closeOnBackdrop={false}>
    {employeeMode && <p className="mb-3 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm font-semibold text-amber-950">This contact is already registered. Please contact your manager before proceeding.</p>}
    <ul className="space-y-2">{duplicateMatches.map((match) => <li key={match.leadId} className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm"><p><strong>{match.leadReference}</strong> · {match.customerName} · {leadStatusLabel(match.status)}</p><p className="text-xs text-slate-700">Submitted match: {match.matchedNumbers.map((item) => item.number).join(", ")}</p>{!employeeMode && <Link className="mt-1 inline-block font-semibold text-blue-800 underline" to={`/leads/${match.leadId}`}>Open lead</Link>}</li>)}</ul>
    <div className="mt-4 flex justify-end"><button type="button" onClick={() => setDuplicateMatches([])} className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold">Return to form</button></div>
  </AppModal>}</>;
}

export default function Leads() {
  const user = getCurrentUser();
  const [savedListState] = useState(() => readRouteListState("manager-leads-list", { tab: "All" as LeadView, search: "", assignedTo: "all", needsReviewOnly: false, leadType: "all" as LeadListQuery["leadType"], pageIndex: 0, pageSize: 10, sorting: [{ id: "leadDate", desc: true }] as SortingState }));
  const [employees, setEmployees] = useState<Assignee[]>([]);
  const [result, setResult] = useState<LeadListResponse>(); const [error, setError] = useState(""); const [settledKey, setSettledKey] = useState("");
  const [tab, setTab] = useState<LeadView>(savedListState.tab); const [search, setSearch] = useState(savedListState.search); const [assignedTo, setAssignedTo] = useState(savedListState.assignedTo); const [needsReviewOnly, setNeedsReviewOnly] = useState(savedListState.needsReviewOnly); const [leadType, setLeadType] = useState<LeadListQuery["leadType"]>(savedListState.leadType);
  const [pageIndex, setPageIndex] = useState(savedListState.pageIndex); const [pageSize, setPageSize] = useState(savedListState.pageSize); const [sorting, setSorting] = useState<SortingState>(savedListState.sorting);
  const [createOpen, setCreateOpen] = useState(false); const [refreshKey, setRefreshKey] = useState(0);
  const sort = sorting[0] || { id: "leadDate", desc: true };
  const query = useMemo<LeadListQuery>(() => ({ view: tab, search: search.trim(), assignedTo, needsReviewOnly, leadType, page: pageIndex + 1, pageSize, sortBy: (sort.id || "leadDate") as LeadListQuery["sortBy"], sortDirection: sort.desc ? "desc" : "asc" }), [assignedTo, leadType, needsReviewOnly, pageIndex, pageSize, search, sort.desc, sort.id, tab]);
  const queryKey = useMemo(() => JSON.stringify(query), [query]);
  useEffect(() => { saveRouteListState("manager-leads-list", { tab, search, assignedTo, needsReviewOnly, leadType, pageIndex, pageSize, sorting }); }, [assignedTo, leadType, needsReviewOnly, pageIndex, pageSize, search, sorting, tab]);
  useEffect(() => { let active = true; listLeads(query).then((data) => { if (!active) return; const lastValidPage = Math.max(0, Math.ceil(data.total / pageSize) - 1); if (pageIndex > lastValidPage) { setPageIndex(lastValidPage); return; } setResult(data); setError(""); }).catch((cause: unknown) => { if (active) { setResult(undefined); setError(cause instanceof Error ? cause.message : "Unable to load leads."); } }).finally(() => { if (active) setSettledKey(queryKey); }); return () => { active = false; }; }, [query, queryKey, refreshKey, pageIndex, pageSize]);
  useEffect(() => { let active = true; getLeadAssignees().then((items) => { if (active) setEmployees(items); }).catch(() => { if (active) setEmployees([]); }); return () => { active = false; }; }, []);
  const counts = result?.counts;
  const columns = useMemo<ColumnDef<Lead>[]>(() => [
    { accessorKey: "customerName", header: "Customer", cell: ({ row }) => <div className="lead-cell-content"><Link className="line-clamp-2 font-semibold text-blue-700 hover:underline" to={`/leads/${row.original.id}`}>{row.original.customerName}</Link><span className="block text-xs text-slate-700">{row.original.phone || "Not recorded"}</span>{row.original.alternatePhone && <span className="block text-xs text-slate-700">Alt: {row.original.alternatePhone}</span>}</div> },
    { accessorKey: "address", header: "Address", cell: ({ getValue }) => <LeadTextPreview text={String(getValue() || "")} label="Address" /> },
    { accessorKey: "leadType", header: "Lead type", cell: ({ getValue }) => <div className="lead-cell-content">{String(getValue() || "Not specified")}</div> },
    { accessorKey: "createdBy", header: "Created by", cell: ({ getValue }) => <LeadTextPreview text={String(getValue() || "Not recorded")} label="Created by" /> },
    { id: "assignedToName", accessorFn: (row) => row.assignedToName || "", header: "Assigned to", cell: ({ row }) => { const assigned = row.original.assignments.filter((assignment) => !assignment.endedAt); return <div className="lead-cell-content">{assigned.length ? assigned.map((assignment) => <div key={assignment.id} className="mb-1 last:mb-0"><span className="block font-semibold">{assignment.employeeName}</span><span className="block text-xs text-slate-500">Assigned {formatLeadDate(assignment.startedAt ? leadTimestampCalendarDate(assignment.startedAt) : null)}</span></div>) : <span>Unassigned</span>}{row.original.schedules.filter((schedule) => schedule.status === "pending").map((schedule) => <span key={schedule.id} className="mt-1 block text-xs font-semibold text-blue-900">Scheduled · {formatLeadDate(schedule.date)}{schedule.employeeName ? ` · ${schedule.employeeName}` : ""}</span>)}</div>; } },
    { accessorKey: "nextFollowUp", header: "Scheduled date", cell: ({row}) => <div className="lead-cell-content">{["Pending", "Follow-up"].includes(row.original.status) && row.original.schedules.filter(schedule => schedule.status === "pending" && (!schedule.assignmentId || row.original.assignments.some(assignment => assignment.id === schedule.assignmentId && assignment.type === "sales" && !assignment.endedAt))).sort((a,b) => a.date.localeCompare(b.date) || a.id-b.id).map(schedule => <span key={schedule.id} className="block text-sm">{formatLeadDate(schedule.date)}{schedule.employeeName && <span className="block text-xs text-slate-500">{schedule.employeeName}</span>}</span>)}</div> },
    { accessorKey: "status", header: "Status", cell: ({ row }) => <div className="lead-cell-content"><span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${statusClass[row.original.status]}`}>{leadStatusLabel(row.original.status)}</span>{row.original.needsAssignmentReviewCount > 0 && <div className="mt-1.5 flex flex-wrap items-center gap-2"><Link className="text-xs font-bold text-red-800 underline underline-offset-2" to={reviewAssignmentLink(row.original)}>Review work ({row.original.needsAssignmentReviewCount})</Link></div>}{row.original.scheduleReviewCount > 0 && <div className="mt-1.5 flex flex-wrap items-center gap-2"><Link className="text-xs font-bold text-red-800 underline underline-offset-2" to={reviewScheduleLink(row.original)}>Review schedules ({row.original.scheduleReviewCount})</Link></div>}</div> },
    { accessorKey: "latestRemark", header: "Latest remark", cell: ({ getValue }) => { const value = String(getValue() || ""); return <LeadTextPreview text={value} label="Latest remark" />; } },
    { id: "referral", accessorFn: (row) => leadSourceText(row), header: "Lead source", cell: ({ row }) => { const text = leadSourceText(row.original); return text ? <LeadTextPreview label="Lead source" text={text} /> : <div className="lead-cell-content" />; } },
    { accessorKey: "ageDays", header: "Age / duration", cell: ({ row }) => {
      const completed = row.original.status === "Completed";
      const createdDate = row.original.createdAt ? leadTimestampCalendarDate(row.original.createdAt) : row.original.leadDate;
      return <div className="lead-cell-content"><span className={`inline-flex items-center gap-1 rounded-full px-2 py-1 text-xs font-semibold ${completed ? "bg-slate-100 text-slate-700" : toneClass[ageTone(row.original.ageDays ?? 0)]}`}><CalendarDays size={13} aria-hidden="true" /><span>{formatLeadAge(row.original.ageDays, row.original.leadDate, row.original.createdAt, row.original.completedAt, completed)}</span></span><span className="mt-1 block text-[11px] text-slate-500">{completed ? leadDateRange(createdDate, row.original.completedAt ? leadTimestampCalendarDate(row.original.completedAt) : null) : `Created ${formatLeadDate(createdDate)}`}</span></div>;
    } },
  ], []);
  const table = useReactTable({ data: result?.leads || [], columns, state: { sorting, pagination: { pageIndex, pageSize } }, manualPagination: true, manualSorting: true, pageCount: Math.max(1, Math.ceil((result?.total || 0) / pageSize)), onSortingChange: (updater) => { setSorting(updater); setPageIndex(0); }, onPaginationChange: (updater) => { const next = typeof updater === "function" ? updater({ pageIndex, pageSize }) : updater; setPageIndex(next.pageSize !== pageSize ? 0 : next.pageIndex); setPageSize(next.pageSize); }, getCoreRowModel: getCoreRowModel(), getSortedRowModel: getSortedRowModel(), getPaginationRowModel: getPaginationRowModel() });
  const resetPage = () => setPageIndex(0); const isLoading = settledKey !== queryKey; const rows = result?.leads || []; const first = result?.total ? pageIndex * pageSize + 1 : 0; const last = Math.min((pageIndex + 1) * pageSize, result?.total || 0);
  const pageCount = Math.max(1, Math.ceil((result?.total || 0) / pageSize));
  const activeFilterCount = Number(Boolean(search.trim())) + Number(assignedTo !== "all") + Number(needsReviewOnly) + Number(leadType !== "all");
  return <DashboardLayout user={user!}><div className="mx-auto min-w-0 max-w-[1500px] space-y-4">
    <header className="flex flex-wrap items-center justify-between gap-3"><h1 id="manager-leads-heading" tabIndex={-1} className="text-2xl font-bold text-slate-900">Leads</h1><div className="flex flex-wrap gap-2"><Link to="/leads/scheduled" className="rounded-lg border border-slate-300 px-3 py-2.5 text-sm font-semibold text-slate-700">Scheduled Leads</Link><button onClick={() => setCreateOpen(true)} className="inline-flex items-center gap-2 rounded-lg bg-blue-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-800"><Plus size={17} /> Create Lead</button></div></header>
    <div role="tablist" aria-label="Lead status views" className="flex flex-wrap gap-2">{LEAD_VIEWS.map((view, index) => <button key={view} role="tab" tabIndex={tab === view ? 0 : -1} aria-selected={tab === view} onKeyDown={(event) => { if (["ArrowRight", "ArrowLeft", "Home", "End"].includes(event.key)) { event.preventDefault(); const at = event.key === "Home" ? 0 : event.key === "End" ? LEAD_VIEWS.length - 1 : (index + (event.key === "ArrowRight" ? 1 : -1) + LEAD_VIEWS.length) % LEAD_VIEWS.length; const next = LEAD_VIEWS[at]; setTab(next); resetPage(); document.getElementById(`lead-view-${next.replaceAll(" ", "-")}`)?.focus(); } }} id={`lead-view-${view.replaceAll(" ", "-")}`} onClick={() => { setTab(view); resetPage(); }} className={`rounded-lg border px-3 py-2 text-sm font-semibold ${tab === view ? "border-blue-300 bg-blue-50 text-blue-800" : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"}`}>{leadStatusLabel(view)}<span className="ml-1.5 rounded-full bg-white/80 px-1.5 py-0.5 text-xs">{counts?.[view] ?? 0}</span></button>)}</div>
    <section className="app-glass rounded-xl border border-slate-200  p-3  sm:p-4" aria-label="Lead filters">
      <div className="flex flex-wrap items-end gap-2">
        <label className="w-full min-w-0 text-xs font-semibold text-slate-700 sm:w-40">Assignee<select value={assignedTo} onChange={(e) => { setAssignedTo(e.target.value); resetPage(); }} className="mt-1 min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm font-normal"><option value="all">All assignees</option><option value="unassigned">Unassigned</option>{employees.map((employee) => <option key={employee.id} value={employee.id}>{employee.fullName}</option>)}</select></label>
        <label className="flex min-h-10 items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3 text-sm font-semibold text-red-900"><input type="checkbox" checked={needsReviewOnly} onChange={(e) => { setNeedsReviewOnly(e.target.checked); resetPage(); }}/>Needs review <span className="rounded-full bg-white px-1.5">{result?.reviewCount ?? 0}</span></label>
        <div role="group" aria-label="Lead type" className="flex min-h-10 flex-wrap items-center gap-1 rounded-lg border bg-slate-50 p-1">{(["all", "Residential", "Commercial"] as const).map((type) => <button type="button" key={type} aria-pressed={leadType === type} onClick={() => { setLeadType(type); resetPage(); }} className={`rounded-md px-2 py-1.5 text-xs font-semibold ${leadType === type ? "bg-white text-blue-800 shadow-sm" : "text-slate-600"}`}>{type === "all" ? "All types" : <span className="inline-flex items-center gap-1">{type === "Residential" ? <Home size={13}/> : <Building2 size={13}/>}{type}</span>}</button>)}</div>
        {activeFilterCount > 0 && <button type="button" onClick={() => { setAssignedTo("all"); setNeedsReviewOnly(false); setLeadType("all"); setSearch(""); resetPage(); }} className="inline-flex min-h-10 items-center gap-1 rounded-lg border px-2.5 text-xs font-semibold"><RotateCcw size={14}/>Clear filters</button>}
      </div>
      <div className="mt-2 flex min-w-0 items-end gap-2">
        <label className="min-w-0 flex-1 text-xs font-semibold text-slate-700">Search customer or phone<span className="relative mt-1 block"><Search size={16} className="absolute left-3 top-3 text-slate-400"/><input value={search} onChange={(e) => { setSearch(e.target.value); resetPage(); }} placeholder="Name or phone" className="min-h-10 w-full rounded-lg border border-slate-300 py-2 pl-9 pr-3 text-sm font-normal" /></span></label>
        <ExportExcelButton endpoint="/leads/export" params={query} disabled={(result?.total || 0) === 0 || isLoading} compactLabel="Export" />
      </div>
    </section>
    <section className="app-glass overflow-hidden rounded-xl border border-slate-200  " aria-label={`${leadStatusLabel(tab)} leads`}>
      {isLoading ? <div className="p-8 text-center text-sm text-slate-600" role="status">Loading leads…</div> : error ? <div className="p-8 text-center"><p role="alert" className="text-sm text-red-700">{error}</p><button onClick={() => setRefreshKey((n) => n + 1)} className="mt-3 rounded-lg border px-4 py-2 text-sm font-semibold">Try again</button></div> : !rows.length ? <div className="p-8 text-center"><p className="font-semibold">{counts?.All === 0 ? "No leads yet." : "No leads match these filters."}</p><p className="mt-1 text-sm text-slate-500">{counts?.All === 0 ? "Create a lead to begin tracking customer follow-up." : "Clear filters or select another view."}</p></div> : <>
        <LeadTableScroll><table className="app-table table-fixed text-left" style={{ width: LEAD_TABLE_COLUMN_WIDTH * columns.length }}><colgroup>{columns.map((column) => <col key={column.id || (column as { accessorKey?: string }).accessorKey} style={leadCellStyle} />)}</colgroup><thead>{table.getHeaderGroups().map((group) => <tr key={group.id}>{group.headers.map((header, index) => <th key={header.id} scope="col" aria-sort={header.column.getIsSorted() === "asc" ? "ascending" : header.column.getIsSorted() === "desc" ? "descending" : "none"} style={leadCellStyle} className={`sticky top-0 border-b border-slate-200 bg-slate-50 px-2 py-2.5 ${index === 0 ? "left-0 z-30" : "z-20"}`}>{header.isPlaceholder ? null : <button type="button" onClick={header.column.getToggleSortingHandler()} disabled={!header.column.getCanSort()} className="inline-flex items-center gap-1 text-left">{flexRender(header.column.columnDef.header, header.getContext())}{header.column.getIsSorted() === "asc" ? <CaretUp size={14} aria-hidden="true" /> : header.column.getIsSorted() === "desc" ? <CaretDown size={14} aria-hidden="true" /> : null}</button>}</th>)}</tr>)}</thead><tbody>{table.getRowModel().rows.map((row) => <tr key={row.id} data-lead-id={row.original.id} className="lead-data-row">{row.getVisibleCells().map((cell, index) => <td key={cell.id} style={leadCellStyle} className={`border-b border-slate-100 p-1 align-top ${index === 0 ? "sticky left-0 z-10 bg-white" : ""}`}><div className="lead-cell-frame">{flexRender(cell.column.columnDef.cell, cell.getContext())}</div></td>)}</tr>)}</tbody></table></LeadTableScroll>
        <footer className="flex flex-col gap-2 border-t border-slate-200 px-3 py-3 text-sm text-slate-600 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:px-4"><div className="flex flex-wrap items-center gap-x-3 gap-y-2"><label className="flex items-center gap-2">Rows<select aria-label="Rows per page" value={pageSize} onChange={(e) => { setPageSize(Number(e.target.value)); setPageIndex(0); }} className="min-h-9 rounded-md border border-slate-300 bg-white px-2">{PAGE_SIZES.map((size) => <option key={size}>{size}</option>)}</select></label><span>Showing {first} to {last} of {result?.total || 0}</span></div><div className="flex items-center justify-between gap-2 sm:justify-end"><button onClick={() => setPageIndex((n) => Math.max(0, n - 1))} disabled={pageIndex === 0} className="inline-flex min-h-10 items-center gap-1 rounded-lg border px-2.5 font-semibold disabled:opacity-50"><ChevronLeft size={16}/>Previous</button><span className="whitespace-nowrap">Page {pageIndex + 1} of {pageCount}</span><button onClick={() => setPageIndex((n) => Math.min(pageCount - 1, n + 1))} disabled={pageIndex + 1 >= pageCount} className="inline-flex min-h-10 items-center gap-1 rounded-lg border px-2.5 font-semibold disabled:opacity-50">Next<ChevronRight size={16}/></button></div></footer>
      </>}
    </section>
  </div>{createOpen && <CreateLeadDialog onClose={() => setCreateOpen(false)} onCreated={() => { setCreateOpen(false); setRefreshKey((n) => n + 1); }} />}</DashboardLayout>;
}
