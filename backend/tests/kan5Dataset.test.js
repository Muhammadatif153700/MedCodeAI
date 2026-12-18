const {verify,score,cases}=require('../scripts/kan5-dataset');
test('synthetic corpus has unique notes, valid output and exact reference evidence',()=>{
  expect(()=>verify()).not.toThrow();
  expect(cases.filter(x=>x.split==='test')).toHaveLength(20);
});
test('evaluation penalizes missing, extra, unsupported and wrong-modifier suggestions',()=>{
  const row=cases.find(x=>x.id==='test-14');
  expect(score(row.expected,row.expected,row.note)).toBe(true);
  const missing=structuredClone(row.expected);missing.cpt=[];
  expect(score(row.expected,missing,row.note)).toBe(false);
  const extra=structuredClone(row.expected);extra.cpt.push(extra.cpt[0]);
  expect(score(row.expected,extra,row.note)).toBe(false);
  const wrong=structuredClone(row.expected);wrong.cpt[0].modifiers=['RT'];
  expect(score(row.expected,wrong,row.note)).toBe(false);
  const evidence=structuredClone(row.expected);evidence.cpt[0].supportingText='not documented';
  expect(score(row.expected,evidence,row.note)).toBe(false);
});
