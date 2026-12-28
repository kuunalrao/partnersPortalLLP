/**
 * Disaster Recovery Helper: Resets all 10 Partner Portal GAS watermarks to 0
 * and immediately triggers a clean full-rebuild delta sync into AWF_Partner_Master_Reporting.
 */
function resetAllPartnerWatermarksAndRebuild() {
  const props = PropertiesService.getScriptProperties();
  const collections = [
    'partners',
    'partner_private',
    'deal_registrations',
    'active_retainers',
    'commission_ledger',
    'partner_invoices',
    'approval_queue',
    'alert_queue',
    'audit_logs',
    'sync_telemetry'
  ];

  collections.forEach(function (col) {
    props.setProperty('LAST_SYNC_TS_' + col, '0');
  });

  Logger.log('All 10 collection watermarks reset to 0. Running full rebuild...');
  runPartnerDeltaSync();
}
