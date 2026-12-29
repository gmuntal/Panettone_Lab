const test = require('node:test');
const assert = require('node:assert/strict');
global.window = {};
require('../app/static/chart-state.js');
const {rangeStart,growthSummary,growthPoints} = window.PanettoneChartState;
const minute = 60000, now = Date.parse('2026-10-18T18:00Z');
const iso = offset => new Date(now + offset*minute).toISOString();
const session = {started_at:iso(-240)};
const rows = factors => factors.map((factor,i)=>({captured_at:iso((i+1-factors.length)*5),factor}));
const rising = rows([1.5,1.55,1.6,1.65,1.7]);
test('closed ranges use session end and clamp at start',()=>{
  const past={...session,ended_at:iso(-30)};
  assert.equal(rangeStart(past,'1',now+1e10),Date.parse(iso(-90)));
  assert.equal(rangeStart(past,'6'),Date.parse(session.started_at));
  assert.equal(rangeStart(session,'3',now),Date.parse(iso(-180)));
  assert.equal(rangeStart(session,'fermentation',now),Date.parse(session.started_at));
});
test('estimates double and triple on stable growth',()=>{
  assert.equal(Math.round(growthSummary(rising,session,now).estimate.time),now+30*minute);
  const summary=growthSummary(rows([2.4,2.45,2.5,2.55,2.6]),session,now);
  assert.equal(summary.estimate.target,3);
  assert.equal(summary.hits[0].time,now-20*minute);
});
test('no forecast after closing or for stale, sparse, flat, noisy or distant targets',()=>{
  assert.equal(growthSummary(rising,{...session,ended_at:iso(0)},now).estimate,null);
  assert.equal(growthSummary(rising,session,now+16*minute).estimate,null);
  for(const series of [[],rising.slice(1),rows([1,1,1,1,1]),rows([1,1.4,1.1,1.2,1.3]),
      rows([1,1.5,1.5,1.5,1.51]),rows([1,1.025,1.05,1.075,1.1]),rows([1.7,1.8,1.9,1.95,1.95]),
      [{captured_at:iso(-45),factor:1.25},...rising.slice(1)]])
    assert.equal(growthSummary(series,session,now).estimate,null);
});
test('isolated readings and duplicate timestamps cannot confirm milestones',()=>{
  const points=rows([1.5,2.1,1.6,1.7,2.2]);
  assert.deepEqual(growthSummary([...points,points.at(-1)],session,now).hits,[]);
  assert.deepEqual(growthSummary(rows([2,2.1,3,3.1]),session,now).hits.map(x=>x.target),[2,3]);
});
test('manual corrections win and uncertain detections are excluded',()=>{
  const frame={camera_ok:true,captured_at:iso(0),measurement:{valid:true,factor:3,quality:'uncertain'}};
  assert.equal(growthPoints([frame]).length,0);
  assert.equal(growthPoints([{...frame,manual_measurement:{valid:true,quality:'manual',factor:1.8}}])[0].factor,1.8);
});
