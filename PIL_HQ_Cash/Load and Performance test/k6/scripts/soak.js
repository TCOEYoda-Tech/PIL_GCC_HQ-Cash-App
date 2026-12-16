// ============================================================
//  HQ Cash Application — Soak Test
//  Purpose : Verify the app stays stable under sustained load over time
//            (memory leaks, connection exhaustion, degradation)
//  VUs     : 20 (flat)
//  Duration: ~30 minutes
//  Run     : k6 run scripts/soak.js
// ============================================================
import { THRESHOLDS } from '../config/config.js';
import { runJourney } from './journey.js';

export const options = {
  vus: 20,
  duration: '30m',
  thresholds: {
    ...THRESHOLDS,
    success_rate: ['rate>0.95'],
  },
  tags: { testType: 'soak', appName: 'HQ-Cash-Application' },
};

export default function () {
  runJourney();
}

export function handleSummary(data) {
  const p95 = data.metrics.http_req_duration?.values?.['p(95)'];
  const errRate = data.metrics.http_req_failed?.values?.rate;
  const passed = (errRate ?? 1) < 0.05;

  console.log('\n========================================');
  console.log('  HQ CASH APPLICATION — SOAK TEST SUMMARY');
  console.log('========================================');
  console.log(`  Status          : ${passed ? 'PASSED' : 'FAILED'}`);
  console.log(`  p95 Duration    : ${p95 ? p95.toFixed(0) + ' ms' : 'N/A'}`);
  console.log(`  Error Rate      : ${errRate !== undefined ? (errRate * 100).toFixed(2) + '%' : '0%'}`);
  console.log('========================================\n');

  return {
    './results/json/soak_results.json': JSON.stringify(data, null, 2),
  };
}
