{{- define "kladograph.name" -}}
{{- .Chart.Name | trunc 63 | trimSuffix "-" -}}
{{- end -}}

{{- define "kladograph.fullname" -}}
{{- if contains .Chart.Name .Release.Name -}}
{{- .Release.Name | trunc 63 | trimSuffix "-" -}}
{{- else -}}
{{- printf "%s-%s" .Release.Name .Chart.Name | trunc 63 | trimSuffix "-" -}}
{{- end -}}
{{- end -}}

{{- define "kladograph.labels" -}}
helm.sh/chart: {{ printf "%s-%s" .Chart.Name .Chart.Version | replace "+" "_" }}
app.kubernetes.io/name: {{ include "kladograph.name" . }}
app.kubernetes.io/instance: {{ .Release.Name }}
app.kubernetes.io/version: {{ .Chart.AppVersion | quote }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
{{- end -}}

{{- define "kladograph.selector" -}}
app.kubernetes.io/name: {{ include "kladograph.name" .root }}
app.kubernetes.io/instance: {{ .root.Release.Name }}
app.kubernetes.io/component: {{ .component }}
{{- end -}}

{{- define "kladograph.serviceAccountName" -}}
{{- if .Values.serviceAccount.create -}}
{{- default (include "kladograph.fullname" .) .Values.serviceAccount.name -}}
{{- else -}}
{{- default "default" .Values.serviceAccount.name -}}
{{- end -}}
{{- end -}}

{{- define "kladograph.backendImage" -}}
{{- printf "%s:%s" .Values.image.backend.repository (default .Chart.AppVersion .Values.image.backend.tag) -}}
{{- end -}}

{{- define "kladograph.frontendImage" -}}
{{- printf "%s:%s" .Values.image.frontend.repository (default .Chart.AppVersion .Values.image.frontend.tag) -}}
{{- end -}}

{{/* Pull secrets for every pod: a name, or a map with name. Empty renders nothing. */}}
{{- define "kladograph.imagePullSecrets" -}}
{{- with .Values.imagePullSecrets }}
imagePullSecrets:
{{- range . }}
  - name: {{ if kindIs "string" . }}{{ . }}{{ else }}{{ .name }}{{ end }}
{{- end }}
{{- end }}
{{- end -}}

{{- define "kladograph.memgraphUri" -}}
{{- if .Values.memgraph.deploy -}}
{{- printf "bolt://%s-memgraph:7687" (include "kladograph.fullname" .) -}}
{{- else -}}
{{- .Values.memgraph.uri -}}
{{- end -}}
{{- end -}}

{{- define "kladograph.accountsConfigMap" -}}
{{- default (printf "%s-accounts" (include "kladograph.fullname" .)) .Values.existingAccountsConfigMap -}}
{{- end -}}

{{/* Database settings shared by the API and the collector. */}}
{{- define "kladograph.dbEnv" -}}
- name: MEMGRAPH_URI
  value: {{ include "kladograph.memgraphUri" . | quote }}
- name: MEMGRAPH_QUERY_TIMEOUT_SECONDS
  value: {{ .Values.memgraph.queryTimeoutSeconds | quote }}
{{- with .Values.memgraph.existingSecret }}
- name: MEMGRAPH_USERNAME
  valueFrom:
    secretKeyRef:
      name: {{ . }}
      key: {{ $.Values.memgraph.usernameKey }}
- name: MEMGRAPH_PASSWORD
  valueFrom:
    secretKeyRef:
      name: {{ . }}
      key: {{ $.Values.memgraph.passwordKey }}
{{- end }}
{{- end -}}

{{/* "true" or "false": api.settingsWrites, else off while the map may be
exposed with no login in front: the chart's ingress, a route of your own in
extraObjects, or a Service that is not ClusterIP. */}}
{{- define "kladograph.settingsWrites" -}}
{{- $v := .Values.api.settingsWrites -}}
{{- if kindIs "bool" $v -}}
{{- $v -}}
{{- else -}}
{{- $exposed := or .Values.ingress.enabled (not (empty .Values.extraObjects)) (ne .Values.frontend.service.type "ClusterIP") -}}
{{- not (and $exposed (not (index .Values "oauth2-proxy").enabled)) -}}
{{- end -}}
{{- end -}}

{{- define "kladograph.validate" -}}
{{- if not (has .Values.deployMode (list "local" "server")) -}}
{{- fail "deployMode must be local or server" -}}
{{- end -}}
{{- /* collector.mode is gone: an install collects only. Dump and feed run from a source checkout. */ -}}
{{- if and .Values.collector.mode (ne (toString .Values.collector.mode) "scan") -}}
{{- fail "collector.mode was removed: an install only collects (scan). Dump and feed run from a source checkout" -}}
{{- end -}}
{{- if and (eq .Values.deployMode "local") (not .Values.localAws.hostPath) -}}
{{- fail "deployMode local needs localAws.hostPath (the node path of your AWS config directory)" -}}
{{- end -}}
{{- if and (eq .Values.deployMode "server") (not .Values.aws.roleName) -}}
{{- fail "deployMode server needs aws.roleName (the role assumed in every account)" -}}
{{- end -}}
{{- range .Values.accounts }}
{{- if not (regexMatch "^[0-9]{12}$" (toString .)) -}}
{{- fail (printf "accounts: %v is not a 12-digit account id (quote it)" .) -}}
{{- end -}}
{{- end -}}
{{- if and (eq .Values.deployMode "server") (not .Values.accounts) (not .Values.existingAccountsConfigMap) -}}
{{- fail "deployMode server needs accounts (or existingAccountsConfigMap)" -}}
{{- end -}}
{{- end -}}

{{/* The oauth2-proxy child chart's Service, as that chart names it. */}}
{{- define "kladograph.oauth2ProxyName" -}}
{{- $sub := index .Values "oauth2-proxy" -}}
{{- if $sub.fullnameOverride -}}
{{- $sub.fullnameOverride | trunc 63 | trimSuffix "-" -}}
{{- else if contains "oauth2-proxy" .Release.Name -}}
{{- .Release.Name | trunc 63 | trimSuffix "-" -}}
{{- else -}}
{{- printf "%s-oauth2-proxy" .Release.Name | trunc 63 | trimSuffix "-" -}}
{{- end -}}
{{- end -}}
