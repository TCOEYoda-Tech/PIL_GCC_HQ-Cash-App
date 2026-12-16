// ============================================================
//  HQ Cash Application — Smoke Test
//  Purpose : Verify the application is UP and the session is valid before
//            running heavier scenarios
//  VUs     : 1
//  Duration: 30s
//  Run     : k6 run scripts/smoke.js
// ============================================================
import { THRESHOLDS } from '../config/config.js';
import { runJourney } from './journey.js';

export const options = {
  vus: 1,
  duration: '30s',
  thresholds: {
    ...THRESHOLDS,
    success_rate: ['rate>0.95'],
  },
  tags: { testType: 'smoke', appName: 'HQ-Cash-Application' },
};

export default function () {
  runJourney();
}

export function handleSummary(data) {
  const p95 = data.metrics.http_req_duration?.values?.['p(95)'];
  const errRate = data.metrics.http_req_failed?.values?.rate;
  const passed = (errRate ?? 1) < 0.05;

  console.log('\n========================================');
  console.log('  HQ CASH APPLICATION — SMOKE TEST SUMMARY');
  console.log('========================================');
  console.log(`  Status          : ${passed ? 'PASSED' : 'FAILED'}`);
  console.log(`  p95 Duration    : ${p95 ? p95.toFixed(0) + ' ms' : 'N/A'}`);
  console.log(`  Error Rate      : ${errRate !== undefined ? (errRate * 100).toFixed(2) + '%' : '0%'}`);
  console.log('========================================\n');

  function dumpChecks(group, indent) {
    (group.checks || []).forEach((c) => {
      if (c.fails > 0) console.log(`${indent}FAILED CHECK: "${c.name}" passes=${c.passes} fails=${c.fails}`);
    });
    (group.groups || []).forEach((g) => dumpChecks(g, indent + '  '));
  }
  if (data.root_group) dumpChecks(data.root_group, '  ');

  return {
    './results/json/smoke_results.json': JSON.stringify(data, null, 2),
  };
}
