// In-process clearinghouse simulator only. No network calls or patient data
// retained. The same reviewed revision always returns the same receipt on retry.
const transitions = {
  SUBMITTED: ['IN_PROCESS'],
  RESUBMITTED: ['IN_PROCESS'],
  IN_PROCESS: ['PENDING_INFO', 'REJECTED', 'DENIED', 'ACCEPTED'],
  ACCEPTED: ['PAID'],
  APPEALED: ['CLOSED'],
};

function submit({ id, revision, formDataJson }) {
  if (!formDataJson.form.codes.length) throw new Error('Missing codes');
  return { externalRef: `MOCK-${id}-${revision}` };
}

function checkStatus({ status, formDataJson }) {
  const { form, authorizationNumber } = formDataJson;
  if (status === 'IN_PROCESS') {
    if (form.plan.authRequired && !authorizationNumber) return 'PENDING_INFO';
    if (authorizationNumber === 'MOCK-REJECT') return 'REJECTED';
    if (authorizationNumber === 'MOCK-DENY') return 'DENIED';
  }
  return transitions[status].at(-1);
}

module.exports = { submit, checkStatus, transitions };
