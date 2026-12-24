import {
  LayoutDashboard, Users, Stethoscope, CalendarDays, Files, ScanLine, ClipboardCheck,
  Building2, Library, ShieldCheck, Activity, Calculator, ReceiptText, ListChecks,
  FileChartColumn, MessageSquare, History, UserRoundCog, UserRound,
} from 'lucide-react';

const all = ['ADMIN', 'BILLING_SPECIALIST', 'CODER', 'REVIEWER'];
const abc = all.slice(0, 3);
const ac = ['ADMIN', 'CODER'];
const ar = ['ADMIN', 'REVIEWER'];
const billing = ['BILLING_SPECIALIST'];
const admin = ['ADMIN'];
export const roleLabels = { ADMIN: 'Administrator', BILLING_SPECIALIST: 'Billing specialist', CODER: 'Coder', REVIEWER: 'Reviewer' };
const route = (slug, title, icon, roles, owner, description) =>
  ({ href: `/${slug}`, title, icon, roles, owner, description });
export const groups = [
  { title: 'Workspace', routes: [
    route('dashboard', 'Dashboard', LayoutDashboard, all, 'Abdul Haseeb', 'Clinical and billing activity for your role.'),
    route('patients', 'Patients', Users, abc, 'Farhan', 'Manage synthetic patient demographics and membership.'),
    route('providers', 'Providers', Stethoscope, abc, 'Farhan', 'Manage clinicians, specialties and provider identifiers.'),
    route('encounters', 'Encounters', CalendarDays, abc, 'Farhan', 'Track encounters from intake through closure.'),
  ] },
  { title: 'Coding & validation', routes: [
    route('records', 'Medical records', Files, all, 'Muhammad Ali', 'Browse encounter records and upload synthetic notes where permitted.'),
    route('coding', 'AI coding', ScanLine, all, 'Muhammad Ali', 'Inspect analyses and evidence-backed coding suggestions.'),
    route('review', 'Code review', ClipboardCheck, ar, 'Muhammad Ali', 'Review suggestions, supporting evidence and modifiers.'),
    route('libraries', 'Coding libraries', Library, ac, 'Muhammad Atif', 'Look up ICD-10, CPT, HCPCS and modifiers.'),
    route('validation', 'Claim validation', ShieldCheck, abc, 'Muhammad Atif', 'Check deterministic rules for reviewed encounters.'),
    route('denial-risk', 'Denial risk', Activity, abc, 'Muhammad Atif', 'Inspect advisory ML evidence separately from rule results.'),
  ] },
  { title: 'Billing & reporting', routes: [
    route('payers', 'Payers & plans', Building2, abc, 'Muhammad Atif', 'Browse payers, plans and role-appropriate rules and rates.'),
    route('reimbursement', 'Reimbursement', Calculator, billing, 'Muhammad Atif', 'Estimate eligible reimbursement and identify missing rates.'),
    route('claims', 'Claims', ReceiptText, billing, 'Abdul Haseeb', 'Prepare, review and submit eligible synthetic claims.'),
    route('follow-up', 'Claim follow-up', ListChecks, billing, 'Abdul Haseeb', 'Follow up on rejected claims and requests for information.'),
    route('reports', 'Reports', FileChartColumn, all, 'Abdul Haseeb', 'View encounter reports and export PDF where permitted.'),
    route('chat', 'Chatbot', MessageSquare, all, 'Abdul Haseeb', 'Ask reference questions in your own conversations.'),
  ] },
  { title: 'Administration', routes: [
    route('audit-logs', 'Audit logs', History, admin, 'Abdul Haseeb', 'Inspect administrative audit history.'),
    route('users', 'User administration', UserRoundCog, admin, 'Farhan', 'Manage approvals, roles and account activity.'),
  ] },
];
export const profileRoute = route('profile', 'Profile', UserRound, all, 'Farhan', 'Manage your own identity and password.');
export const routes = [...groups.flatMap(group => group.routes), profileRoute];
export const routeFor = pathname => routes.find(item => pathname === item.href || pathname.startsWith(item.href + '/'));
