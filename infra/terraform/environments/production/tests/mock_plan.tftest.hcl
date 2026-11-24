# Offline plan test: mocked AWS provider, no credentials, no API calls.
# Run: terraform init -backend=false && terraform test
# Proves the configuration evaluates (variables, validations, for_each,
# cross-module wiring); it does NOT prove the plan would succeed against AWS.

mock_provider "aws" {
  mock_data "aws_caller_identity" {
    defaults = {
      account_id = "111111111111"
      arn        = "arn:aws:iam::111111111111:user/mock"
    }
  }

  mock_data "aws_partition" {
    defaults = { partition = "aws" }
  }

  mock_data "aws_region" {
    defaults = { region = "ap-south-1", name = "ap-south-1" }
  }

  mock_data "aws_availability_zones" {
    defaults = { names = ["ap-south-1a", "ap-south-1b", "ap-south-1c"] }
  }

  mock_data "aws_elb_service_account" {
    defaults = { arn = "arn:aws:iam::222222222222:root" }
  }

  mock_data "aws_iam_policy_document" {
    defaults = { json = "{\"Version\":\"2012-10-17\",\"Statement\":[]}" }
  }

  mock_resource "aws_kms_key" {
    defaults = { arn = "arn:aws:kms:ap-south-1:111111111111:key/00000000-0000-0000-0000-000000000000" }
  }

  mock_resource "aws_db_instance" {
    defaults = {
      master_user_secret = [{ secret_arn = "arn:aws:secretsmanager:ap-south-1:111111111111:secret:rds-mock", kms_key_id = "k", secret_status = "active" }]
    }
  }
}

# The random provider is NOT mocked: it needs no credentials, and mock
# providers cannot mock ephemeral resources (used for the Redis AUTH token).

variables {
  acm_certificate_arn    = "arn:aws:acm:ap-south-1:111111111111:certificate/00000000-0000-0000-0000-000000000000"
  api_hostname           = "api.production.example.com"
  alb_ingress_ipv4_cidrs = ["173.245.48.0/20", "103.21.244.0/22"]
  image_tags = {
    api               = "abc1234"
    "ai-service"      = "abc1234"
    "temporal-worker" = "abc1234"
    "provider-worker" = "abc1234"
    "voice-agent"     = "abc1234"
    web               = "abc1234"
    admin             = "abc1234"
  }
}

run "default_plan" {
  command = plan

  assert {
    condition     = length(module.service) == 5
    error_message = "Expected the five backend services when web/admin are disabled."
  }

  assert {
    condition     = !contains(keys(module.alb.target_group_arns), "admin")
    error_message = "Admin must not be routed by default."
  }
}

run "with_web_and_admin" {
  command = plan

  variables {
    enable_web          = true
    web_hostname        = "app.production.example.com"
    enable_admin        = true
    admin_hostname      = "admin.production.example.com"
    admin_allowed_cidrs = ["198.51.100.0/24"]
  }

  assert {
    condition     = length(module.service) == 7
    error_message = "Expected seven services with web and admin enabled."
  }
}

run "admin_without_allowlist_is_rejected" {
  command = plan

  variables {
    enable_admin   = true
    admin_hostname = "admin.production.example.com"
  }

  expect_failures = [var.admin_allowed_cidrs]
}

run "latest_tag_is_rejected" {
  command = plan

  variables {
    image_tags = {
      api               = "latest"
      "ai-service"      = "abc1234"
      "temporal-worker" = "abc1234"
      "provider-worker" = "abc1234"
      "voice-agent"     = "abc1234"
    }
  }

  expect_failures = [var.image_tags]
}

# T-09 / review finding P1-1: the legacy shared HMAC key must fail closed.
run "legacy_hmac_closed_by_default" {
  command = plan

  assert {
    condition     = local.base_env.INTERNAL_HMAC_ALLOW_LEGACY_SHARED == "false"
    error_message = "The legacy shared-key window must be closed by default."
  }
  assert {
    condition     = alltrue([for svc, s in local.service_secrets : !contains(keys(s), "INTERNAL_SERVICE_HMAC_SECRET")])
    error_message = "No service may receive the legacy shared key while the window is closed."
  }
}

run "legacy_hmac_window_requires_expiry" {
  command = plan

  variables {
    internal_hmac_allow_legacy_shared = true
  }

  expect_failures = [terraform_data.internal_hmac_legacy_window_guard]
}

run "legacy_hmac_window_never_reaches_non_signers" {
  command = plan

  variables {
    internal_hmac_allow_legacy_shared   = true
    internal_hmac_legacy_window_expires = "2999-01-01T00:00:00Z"
  }

  assert {
    condition     = contains(keys(local.service_secrets["api"]), "INTERNAL_SERVICE_HMAC_SECRET")
    error_message = "During the window the api still needs the legacy key."
  }
  assert {
    condition = alltrue([for svc in ["provider-worker", "voice-agent"] :
    !contains(keys(local.service_secrets[svc]), "INTERNAL_SERVICE_HMAC_SECRET")])
    error_message = "provider-worker and voice-agent never sign internal calls and must not hold the legacy key."
  }
}
