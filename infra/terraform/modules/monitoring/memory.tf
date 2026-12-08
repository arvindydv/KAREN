# Phase 03 memory observability (ADR-0036 §12.1, L-09; M7). Disabled by default: the API emits
# karen_memory_* through OpenTelemetry, but no OTel → CloudWatch export is deployed yet. With
# treat_missing_data = "notBreaching" these alarms would stay OK (silent) on missing data, so they
# must not be relied on until that pipeline exists. Enable together with it and APP-4.
#
# Dimensions: each alarm lists the EXACT label sets the API emits (`variants`), because a
# CloudWatch metric with dimensions is a different metric from one without (review of #62: the
# first version alarmed on the dimensionless metric, which is never emitted). Multi-variant alarms
# sum the variants with metric math. NOT VERIFIED: an exporter may add resource dimensions
# (service.name …); re-check the dimension sets against the real exporter before enabling.

locals {
  memory_ns = var.app_metrics_namespace
  memory_alarm_defs = {
    # A memory write in finalize() or a workflow start failed (reply still committed).
    # Emitted: memory-turn.service.ts {stage=finalize}; memory-extraction.service.ts {stage=start}.
    enqueue_failures = {
      metric   = "karen_memory_job_enqueue_failures_total", stat = "Sum", threshold = 0,
      period   = 300, periods = 1, desc = "Memory job enqueue/start failures (finalize or start)",
      variants = [{ stage = "finalize" }, { stage = "start" }]
    }
    # Non-terminal jobs had to be terminated after the DB-held max age (H7): a workflow problem.
    # Emitted without attributes (memory-maintenance.service.ts).
    stale_terminations = {
      metric = "karen_memory_jobs_stale_terminated_total", stat = "Sum", threshold = 0,
      period = 3600, periods = 1, desc = "Extraction jobs terminated as stale", variants = [{}]
    }
    # Items dropped by wire validation should never happen (write-time policy is the primary guard).
    # Emitted: memory-retrieval.service.ts {reason=schema}.
    retrieval_drops = {
      metric   = "karen_memory_retrieval_dropped_total", stat = "Sum", threshold = 0,
      period   = 300, periods = 1, desc = "Retrieved memories dropped by wire validation",
      variants = [{ reason = "schema" }]
    }
    # Retrieval latency of successful retrievals (target p95 < 150 ms, arch §6.7).
    # Emitted: memory-retrieval.service.ts {status=on} (and {status=unavailable} on failure).
    retrieval_latency = {
      metric = "karen_memory_retrieval_duration_ms", stat = "p95", threshold = 150,
      period = 300, periods = 3, desc = "Memory retrieval p95 above 150 ms", variants = [{ status = "on" }]
    }
    # Re-kick could not even call start (Temporal unreachable).
    rekick_failures = {
      metric = "karen_memory_rekick_total", stat = "Sum", threshold = 0,
      period = 900, periods = 1, desc = "Memory re-kick start failures", variants = [{ result = "start_failed" }]
    }
  }
  memory_alarms = { for k, v in local.memory_alarm_defs : k => v if var.memory_alarms_enabled }
}

resource "aws_cloudwatch_metric_alarm" "memory" {
  for_each = local.memory_alarms

  alarm_name          = "${var.name_prefix}-memory-${replace(each.key, "_", "-")}"
  alarm_description   = "${each.value.desc} (Phase 03 memory; runbook docs/runbooks/memory-operations.md)"
  evaluation_periods  = each.value.periods
  comparison_operator = "GreaterThanThreshold"
  threshold           = each.value.threshold
  treat_missing_data  = "notBreaching"
  alarm_actions       = local.actions
  ok_actions          = local.actions

  dynamic "metric_query" {
    for_each = { for i, d in each.value.variants : "m${i}" => d }
    content {
      id          = metric_query.key
      return_data = length(each.value.variants) == 1
      metric {
        namespace   = local.memory_ns
        metric_name = each.value.metric
        period      = each.value.period
        stat        = each.value.stat
        dimensions  = length(metric_query.value) > 0 ? metric_query.value : null
      }
    }
  }

  dynamic "metric_query" {
    for_each = length(each.value.variants) > 1 ? ["total"] : []
    content {
      id          = "total"
      label       = each.value.desc
      expression  = join(" + ", [for i, _ in each.value.variants : "FILL(m${i}, 0)"])
      return_data = true
    }
  }
}

resource "aws_cloudwatch_dashboard" "memory" {
  count          = var.memory_alarms_enabled ? 1 : 0
  dashboard_name = "${var.name_prefix}-memory"
  dashboard_body = jsonencode({
    widgets = [
      for i, w in [
        { title = "Retrieval outcomes by memory_status", metrics = [["${local.memory_ns}", "karen_memory_retrieval_outcome_total"]], stat = "Sum" },
        { title = "Retrieval duration p95 (ms)", metrics = [["${local.memory_ns}", "karen_memory_retrieval_duration_ms"]], stat = "p95" },
        { title = "Retrieval drops (wire validation)", metrics = [["${local.memory_ns}", "karen_memory_retrieval_dropped_total"]], stat = "Sum" },
        { title = "Extraction jobs by outcome", metrics = [["${local.memory_ns}", "karen_memory_extraction_jobs_total"]], stat = "Sum" },
        { title = "Candidate decisions", metrics = [["${local.memory_ns}", "karen_memory_candidates_total"]], stat = "Sum" },
        { title = "Rejections by class", metrics = [["${local.memory_ns}", "karen_memory_rejections_total"]], stat = "Sum" },
        { title = "Enqueue failures", metrics = [["${local.memory_ns}", "karen_memory_job_enqueue_failures_total"]], stat = "Sum" },
        { title = "Stale terminations / re-kicks", metrics = [["${local.memory_ns}", "karen_memory_jobs_stale_terminated_total"], ["${local.memory_ns}", "karen_memory_rekick_total"]], stat = "Sum" },
        { title = "Purge deleted rows by category", metrics = [["${local.memory_ns}", "karen_memory_purge_deleted_total"]], stat = "Sum" },
        { title = "Extraction cost (micro-USD)", metrics = [["${local.memory_ns}", "karen_memory_extraction_cost_micro_usd_total"]], stat = "Sum" },
        ] : {
        type   = "metric"
        x      = (i % 2) * 12
        y      = floor(i / 2) * 6
        width  = 12
        height = 6
        properties = {
          title   = w.title
          metrics = w.metrics
          stat    = w.stat
          period  = 300
          region  = data.aws_region.current.region
          view    = "timeSeries"
        }
      }
    ]
  })
}

data "aws_region" "current" {}
