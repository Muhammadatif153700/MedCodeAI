'use client';

import { useState } from 'react';
import { useApiQuery } from '@/hooks/use-api-query';
import { PageHeader, ContextDrawer } from '@/components/layout/workbench';
import { Button, Input, Select } from '@/components/ui/controls';
import { Card, DataTable, Pagination } from '@/components/ui/surfaces';
import { FetchState, dateTime } from '@/features/records/shared';
import { formValues } from '@/features/entities/directory';
import s from '@/features/entities/directory.module.css';

export function AuditLogs() {
  const [page,setPage] = useState(1);
  const [filters,setFilters] = useState({});
  const query = useApiQuery('/audit-logs',{ ...filters,page,limit:25 });
  function apply(event) {
    event.preventDefault();
    const values = formValues(event.currentTarget);
    values.action = values.action.toUpperCase();
    if (values.startDate) values.startDate += 'T00:00:00.000Z';
    if (values.endDate) values.endDate += 'T23:59:59.999Z';
    setPage(1);
    setFilters(values);
  }
  return <>
    <PageHeader title="Audit logs" description="Administrator-only chronological activity history.">
      <ContextDrawer title="Privacy notes"><p>Only audit metadata is shown. An unknown actor is displayed as unidentified.</p></ContextDrawer>
    </PageHeader>
    <div className={s.stack}><Card className={s.form}>
      <form className={s.form} onSubmit={apply} onReset={()=>{setFilters({});setPage(1);}}>
        <div className={s.filters}>
          <Input name="userId" label="User ID" type="number" min="1"/>
          <Input name="action" label="Action" placeholder="Exact event name" list="events"/>
          <datalist id="events">{['USER_LOGIN_SUCCESS','USER_LOGIN_FAILED','USER_REGISTERED','CLAIM_VALIDATED','CLAIM_SUBMITTED','REPORT_EXPORTED','RECORD_UPLOADED','AI_ANALYSIS_COMPLETED'].map(a=><option key={a} value={a}/>)}</datalist>
          <Select name="entity" label="Entity"><option value="">All entities</option>
            {'USER ROLE PATIENT PROVIDER ENCOUNTER MEDICAL_RECORD AI_ANALYSIS CODING_SUGGESTION SUGGESTION_MODIFIER PAYER INSURANCE_PLAN PAYER_RULE CODE_LIBRARY RATE_REFERENCE CLAIM_EDIT_RULE VALIDATION_RESULT VALIDATION_RUN DENIAL_RISK REPORT CLAIM CLAIM_STATUS_HISTORY CHAT_SESSION AUDIT_LOG'.split(' ').map(e=><option key={e}>{e}</option>)}
          </Select>
          <Input type="date" name="startDate" label="From (UTC)"/><Input type="date" name="endDate" label="Through (UTC)"/>
        </div>
        <div className={s.row}><Button type="submit">Apply filters</Button><Button type="reset" variant="secondary">Clear</Button></div>
      </form>
      <FetchState query={query}/>
      {query.data && <DataTable caption="Audit logs" rows={query.data} columns={[
        {key:'timestamp',label:'Time',render:r=>dateTime(r.timestamp)},
        {key:'userId',label:'Actor',render:r=>r.user?.name || (r.userId?'User '+r.userId:'Unidentified')},
        {key:'action',label:'Action'},{key:'entity',label:'Entity'},{key:'entityId',label:'Entity ID'},{key:'ipAddress',label:'IP'},
      ]}/>}
      <Pagination meta={query.meta} onPage={setPage}/>
    </Card></div>
  </>;
}
