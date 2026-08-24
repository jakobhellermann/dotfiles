---
name: local-call-test
description: "Entrypoint für \"teste lokal\": ein echter Call wird durch den LOKAL laufenden telco-Service gegen dev-Infrastruktur geroutet (ohne Deploy). Ermittelt den betroffenen Service, delegiert an das service-spezifische Cookbook im Repo und hält das service-übergreifende Wissen (baresip, hepcli, Cleanup). Use when the user says \"teste lokal\" or wants to validate a telco-service patch end-to-end locally."
---

# Teste lokal (telco services)

Ziel: einen Patch/ein Verhalten end-to-end validieren, indem ein **echter dev-Call** durch den lokal laufenden Service geht. Kein Deploy, kein Mock-Server.

## 1. Betroffenen Service bestimmen

- Liegt das cwd in `~/dev/bauhaus/<service>` → das ist der Service.
- Sonst aus Kontext ableiten (aktives Ticket/Story nennt den Service, z.B. Jira-Component).
- Mehr als ein Kandidat oder keiner erkennbar → **nachfragen**, nicht raten.

## 2. Service-spezifisches Cookbook lesen (das Detailwissen)

Je nach Service liegt das Rezept im Repo — **immer das Cookbook lesen, bevor Tools benutzt werden**:

| Service | Cookbook |
|---|---|
| trunking-telco-service | kein Cookbook auf `main` (nur `localToDev`-Profil in der AGENTS.md) — erst ansprechen |
| pbxcore-telco-service | `AGENTS.md` → „Local to Dev" + „Rerouting dev calls to your local instance" (Slots, Read-Models, Ports). Ausführlicheres Cookbook nur auf Branch `wip/local-development-skills` (`.claude/skills/local-call-test/`) |
| hi-iti-simple-call-service | `AGENTS.md` → „Local call test against dev" — braucht zusätzlich einen lokalen pbxcore |
| channel-telco-service | `.env.example` + `scripts/run-local-to-dev.sh` im Repo (Profil `local-to-dev`); Details unten in Abschnitt 4a |

Existiert für den Service kein Cookbook: das zuerst ansprechen und aufwärts bauen (Muster: eines der obigen), nicht ohne Doku improvisieren. Account-Grundlagen (Nummern, Extensions, Trunks, SIP-Creds, Footguns): `~/dev/me/ai-playground-account/AGENTS.md`.

## 3. Service-übergreifende Regeln (immer gültig)

- **pbxcore-Klone**: kanonisch ist `~/dev/bauhaus/pbxcore-telco-service` (User-Klon, trägt lokale
  WIP-Commits). `~/dev/bauhaus/pbxcore-main-ws` ist der dedizierte Experimentier-Klon (clean main,
  gleiche Remote): lokale pbxcore-Runs (Slot-Config, Start-Skripte, Prototyp-WIP) laufen von dort,
  damit die User-WIP-Chain unberührt bleibt. Review-fähiger Stand am Ende dorthin portieren.

- **`HI_ITI_SIMPLE_CALL_SERVICE_LOCAL_<n>` als Routing-Ziel heißt: ein LOKALER pbxcore auf Slot n** (ITI-Topic `iti.public.team.pbxcorelocal<n>.events`). Der deployte dev-pbxcore konsumiert das nicht — eine `external-api-config` für den LOCAL-Slot auf dem deployten pbxcore wird nie gelesen (verifiziert 2026-10-19: Alice-Session wählt, für Bob entsteht keine Session). Ein lokaler Hi:ITI-Service braucht also immer einen lokalen pbxcore davor; der ruft den Service direkt über `localhost`, kein Tunnel nötig.
- **Was auf den LOCAL-Slot zeigen muss**: Nummer (number-routing, eingehend) **und** Endpunkt (endpoint-routing `incoming`) des Ziels — interne Anrufe wählen das Ziel als Endpunkt, die Nummer allein greift dort nicht. Bei internen Anrufen zusätzlich der **Anrufer-Endpunkt `outgoing`**: der pbxcore der Anrufer-Seite legt die Internal-Call-Korrelation in SEINER DB ab; liegen beide Seiten auf verschiedenen pbxcores, verwirft die Zielseite mit „No internal call correlation found".

- **Compose-Stack manuell hochfahren** vor jedem Run: `set -a; . ./.env; set +a && docker compose up -d`. Spring stoppt den Stack sonst beim Kontext-Shutdown (jeder Run zahlt vollen Start) und liest nach einem colima-Restart `Exited(255)`-Container als "already running".
- **Jeden Call mit `X-Client-Correlation-ID: test-<slug>-<uuid>` fahren** — der Wert wird `callSid` der Quell-Session und wandert als `X-TELCO-CAPTURE-ID` durch alle Folge-Sessions; damit ist die ganze Kette findbar ohne Loki-Grep.
- **baresip-MCP**: Account-Devices über TCP + `sip.dev.sipgate.de` (NAT-Pinhole für eingehende INVITEs); Trunks über UDP + `sipconnect.dev.sipgate.de` (TCP/TLS existiert für Trunking nicht) mit AOR-Domain `sipconnect.sipgate.de`; Callees brauchen `auto_answer_after_seconds`; baresip spielt lokales Audio (Ringback, Klingelton, empfangenes RTP) über coreaudio auf den System-Default-Output — per-App-Volume-Tools (Background Music) erfassen die bundle-losen CLI-Prozesse nicht (Slider-Liste kommt aus NSWorkspace runningApplications + Bundle-ID-Keys → kein Eintrag, auch nicht unter „More Apps"). Stummschalten: `BARESIP_AUDIO_PLAYER=none` als env des baresip-MCP in `~/.pi/agent/mcp.json` (greift erst nach Agent-Restart; Device-Namen als Wert müssen leerzeichenfrei sein, baresip kappt Config-Werte beim ersten Whitespace). Media-Verifikation weiterhin über HEPIC/Logs, nicht übers Ohr.
- **HEPIC nur über die `hepcli`-MCP-Tools** (`call_search`/`call_transaction`/`export_transaction`) — nie die Capture-SPA per curl reverse-engineeren. Responses >100k Zeichen landen als **einzeilige** Cache-Datei: `grep -o`/python, keine Zeilenzählung. HEPIC-Shares verfallen (~10 Tage Retention) — Original-Calls danach unrekonstruierbar.
- **Call-Inspektion**: `neopbx-devtools getCall(id=callSid)` — Response ist riesig, ins File und mit jq filtern. ITI-Event-Payloads (z.B. `forwardingHistory`) stehen in den Logzeilen → `searchsessions` im schmalen Zeitfenster.
- **Evidenz-Disziplin**: leere Treffer erst nach Positiv-Kontrolle als Befund werten (Control-Query im bekannten guten Fenster); wenn eine Sackgasse länger als 2 Versuche dauert → anderen Weg über Tools suchen oder nachfragen.

## 4. Geschriebene Szenarien (neo-telco-tests) gegen den lokalen Stack

Szenarien laufen **nativ** per Maven/Failsafe — kein Docker-Image, kein calltest-runner-Container:
`baresip` kommt vom PATH, die Account-Topologien (inkl. SIP-Passwörter) liegen als JSON im Repo.

- **Lokaler Test-Branch**: `calltest-copy` → `calltest-copy-local` (jj-Chain im
  neo-telco-tests-Klon). `calltest-copy` zeigt `Dev.kt` auf die hellermann-Copy-Topologien
  (`~/.config/sipgateaccounts/hellermann-dev-{primary,extern}.json`), `calltest-copy-local`
  enthält `LocalServiceRouting` (`routeVoizasToService` = Nummer+Endpoint incoming,
  `routeCallersToService` = Endpoint outgoing → `HI_ITI_SIMPLE_CALL_SERVICE_LOCAL_2`) und die
  lokalen Erwartungen der 3288-Tests. Neue lokale Szenario-Anpassungen als Commit auf dieser
  Chain, nie auf main.
- **Ausführen**: `make dev.<Klassenname>` bzw. `make 'dev.<paket>.**'` (ruft mvn failsafe auf;
  Reports unter `calltest-suites/target/failsafe-reports/`, im Failure hängt der SIP-Trace an der
  Assertion). Echte dev-Calls: auf den deklarativen Test-Accounts (hellermanndeclarativeneo,
  Ai-Playground) freigegeben und autonom lauffähig, andere Accounts nur nach Freigabe; nie
  parallel zum getriggerten Deployment-Suite-Lauf derselben Devices.
- **Api-Transfer-Szenarien** brauchen den hi-iti-call-test-service lokal: jar mit
  `--spring.profiles.active=local`, per `.env` (Muster `.env.example`) zeigen `PBXCORE_SERVICE_URL`
  aufs lokale pbxcore und `SERVICE_DB_HOST`/`LOCAL_DB_HOST_PORT` auf die eigene MySQL (compose;
  Port per porthash, 3308/3309 waren früher manuell gewählt). Im lokalen neo-telco-tests-Commit
  `devCallTestServiceTransfers` auf `http://localhost:8081` umstellen.
- **Eigene Webhook-Antworten im call-test-service**: Testfall-Typen hängen an `sipgate.tests.configs`
  (key = gewählte Nummer). Für persönliche Nummern KEINE tracked yaml ändern, sondern beim Start
  `-Dspring.config.additional-location=file:<config.yaml>` mitgeben. Der Service ohne korrekte
  `SERVICE_DB_HOST`-Env hängt im Webhook (Hikari-Timeout) statt zu antworten — pbxcore sieht dann
  leere Actions und der Anruf stirbt. Wichtig beim Nachbau von simple-call-service-Verhalten:
  der deployte simple-call-service echoed `from.number` ins dial-`callerId`; ohne das geht das
  interne Bein anonym raus (dial callerId null → ResolvedCallerId.Anonymous → ITI blankt die
  Identity für die interne Verbindung).
- **Postcall-lokal (BAUHAUS-3441, verifiziert 2026-11)**: pbxcore lokal mit
  `AUDIOSTREAMS_POSTCALL_TRANSCRIPTION_URL=http://localhost:1055` starten, external-api-config
  des LOCAL-Slots auf den lokalen call-test-service (`http://localhost:8081/webhook`) zeigen.
  Grün verifizierbar bis zum Recording-Stop: Announce (201, 2 Tracks), announceStart je Track mit
  presignter uploadUrl, beide Aufnahmen auf dem sipgate-Hub, Stop bei Hangup, genau ein
  PostcallTranscriptionAnnounced im Journal trotz ungeflaggter Parallel-Calls. Der Upload selbst
  geht lokal NICHT durch: der deployed recording-service erreicht die presignte localhost-S3-URL
  nicht ( localhost im Pod), ebenso wenig die Callbacks zurück an den lokalen pbxcore —
  Topologie-Artefakt, keine Produktgrenze; die Upload-Verifikation braucht die deployte Strecke
  oder einen lokalen recording-service. Der Track-Status-Push (BAUHAUS-3442) geht per HTTP an
  den lokalen p-t-s (`PUT /transcriptions/{transcriptionId}/tracks/{trackId}/status`); bis der
  Endpoint (BAUHAUS-3444) existiert, antwortet der p-t-s 404, pbxcore retried 3× und zählt
  `pbxcore_postcall_transcription_track_status_failure`. Kein Kafka auf diesem Hop —
  Recording-Callbacks lassen sich synthetisch nachstellen: POST /recordings/callback?sessionId=<id>
  mit {recordingId, statusCallbackEvent, recordingStartTime, recordingEndTime} gegen den lokalen
  pbxcore (Recording-IDs aus dem Journal in der lokalen Postgres, Schema pbxcore_telco_service).
- **Ports**: hi-iti-simple-call-service liest `LOCAL_SIMPLE_CALL_SERVICE_PORT` aus seiner `.env`
  (8080 ist frei für pbxcore, dessen default der call-test-service-Default-URL entspricht).
- **Read-Models des lokalen pbxcore**: Der read-model-writer braucht frische, eindeutige Consumer-Group-IDs — sonst fehlen lokal historische Routing-Events (interne Transfers wählen ins Leere). Die localToDev-Defaults enden auf `-local` und teilen sich alle Entwickler (deren Offsets überspringen alte Events); mit dem deployed Writer kollidieren sie nicht (der hängt `-<cluster-location>` an). Persönliche Namen stehen in
  `pbxcore-read-model-writer/src/main/resources/application-localToDev-gitignored-custom.properties`
  (Suffix `-local-hellermann`) und werden **beim Build ins Jar gepackt** — nach Änderung neu
  bauen. DB-Wipe ⇒ neue Namen ⇒ earliest ⇒ Full-Replay.

## 4a. Channel-Szenarien lokal (channel-telco-service, verifiziert 2026-11)

Der channel-telco-service (Java, JDK 27!) läuft lokal mit Profil `local-to-dev`: `scripts/run-local-to-dev.sh` liest `./.env` (Vorlage `.env.example`, Secrets aus dem sipgate-deployment-Ansible-Vault: `environments/dev/vars/nautilus_mysql_user_create/vault.yml` + `nautilus_kafka_user_create/vault.yml`; Vault-Passwort aus 1Password „Ansible-Vault" im Tech-Vault). Fallstricke:

- **`HI_ITI_URL` auf den lokalen pbxcore** (`http://localhost:8080`) zeigen: der Kanal steuert den Call per `UpdateDialTargets` gegen den pbxcore, der die Session besitzt (Split-Brain → Session nicht gefunden).
- **Kafka-Consumer-Groups personalisieren** (Skript macht es via `LOCAL_KAFKA_GROUP_SUFFIX`): festes `channel-telco-service` im Deploy klaut die lokale Instanz Partitionen (und umgekehrt). Neue Group + `auto.offset.reset=earliest` = State-Replay beim ersten Start, einmalig okay.
- **Truststore**: Repo hat keinen kommittierten Keystore; `JAVA_TOOL_OPTIONS` mit `javax.net.ssl.trustStore` auf `pbxcore-main-ws/docker/sipgate-java-keystore` (Passwort `changeit`) setzen, sonst PKIX gegen dev-Kafka. mySQL+Kafka-Hosts via VPN erreichbar; die acd-DB (`acd_telco`) wird mit dem deployten Service geteilt (Session-Zeilen pro callSid, kein Konflikt für eigene Calls).
- **Webhook-Vertrag des Kanals**: Kanal-Webhook validiert `to.id` als UUID und weist Endpoint-Legs mit 400 ab. Deshalb braucht der Slot ZWEI Webhook-Config-Namen (beide landen auf demselben ITI-Topic; Webhook-Wahl ist pro Session, siehe pbxcore AGENTS.md):
  - `HI_ITI_SIMPLE_CALL_SERVICE_LOCAL_2` → lokaler channel-telco (`/webhook/incomingCall`): Kanal-Session (Nummern-Routing, targetId = Kanal-UUID)
  - `ITI_SIPGATE_PBXCORE_LOCAL_2` → lokaler simple-call (`/webhook`): Caller-Outbound-Leg (to ohne id) und Member-Legs (internal call, to.id = Endpoint)
- **Member-Leg muss auf denselben pbxcore**: Room-Invite ist ein Internal Call, Korrelation liegt in der lokalen pbxcore-Postgres; deployed-Gegenstück verwirft mit NOT_FOUND.
- Routing im Test: Caller-Endpoint outgoing + Member-Endpoint incoming auf `ITI_SIPGATE_PBXCORE_LOCAL_2`, Kanal-Nummer incoming auf `HI_ITI_SIMPLE_CALL_SERVICE_LOCAL_2` (targetId = Kanal-UUID), im `@AfterEach` zurück (Kanal-Nummer deployed = `HI_ITI_CHANNEL`!).
- Working-Set: Szenarien in neo-telco-tests `tests/local/callerid/Local*Channel*IT` (Chain-Kommits `local:`).

## 4b. IVR-Szenarien lokal (ivr-telco-service, verifiziert 2026-12, PRD-129)

- IVR-Slot: `HI_ITI_IVR_LOCAL[_1,_2]` (retel-controller dev-Mapping `iti-target-type-to-topic-dev.csv`, ausgerollt 2026-12-03); `scripts/route-account` routet IVRs mit. sipgate-deployment `iti_target_types.yml` ist nur die ACL-Topic-Liste, kein Mapping.
- Webhooks am lokalen pbxcore: `HI_ITI_IVR_LOCAL_2` -> `http://localhost:8084/incoming-call?format=json`, `HI_ITI_CHANNEL_LOCAL_2` -> `http://localhost:8083/webhook/incomingCall?format=json`. VOR dem Routing setzen und den read-model-writer danach neu starten (cached `isRelevantTargetType`).
- Nach einem DB-Wipe (Postgres-Container neu angelegt) fehlen Configs UND Read-Models: Configs neu setzen, read-model-writer mit frischen Consumer-Groups starten (`'-Dservice-kafka.consumer.<name>.group-id=${spring.application.name}-...-<datum>'`, gequotet), sonst fehlt u.a. `internal_caller_id_read_model` (Symptom: interner Anrufer erscheint mit dem Namen des Ziels).
- ivr-telco-service: Profil `localToDev`, `KAFKA_PASSWORD` = `vault_nautilus_kafka_user_password.ivr_telco_service` (dev-Vault, nie in den Chat), Truststore wie channel-telco, `--server.port=8084`; Consumer-Group ist zufällig, IVR-Configs werden bei jedem Start replayed (In-Memory).
- ivr-ITs starten per spring-docker-compose eine Kafka auf 29092 und kollidieren mit dem pbxcore-Compose-Stack: vorher pbxcore-Compose stoppen (fragen!), danach nur `pbxcore-telco-postgres-db` wieder hochfahren.
- Start-Skripte und Logs: `/tmp/prd129/start-{rmw,pbxcore,ivr,channel}`.

- **Stale `target/classes` in neo-telco-tests**: Topologien rotieren (account-provisioning `freshNumber()`), und Maven löst die Accounts-Symlinks beim Build zu Kopien auf; `just dev1` wiped target nie. Nach Topologie-/Dev.kt-Wechsel: `rm -rf calltest-suites/target`. Symptom einer stale Copy: erwartete Nummern im Test passen zu KEINER aktueller Topologie.
- **Kontrollexperiment sauber fahren**: ein „deployed sollte das können"-Test mit Devices, die man vorher auf LOCAL_2 geroutet hat, läuft durch den eigenen lokalen Stack (Kontamination). Vor dem Kontrolllauf Routing der beteiligten Devices auf deployed zurücksetzen UND verifizieren, welcher Stack den Call hatte (lokales pbxcore-Log nach der gewählten Nummer greppen), bevor „deployed ist rot" behauptet wird. Fleet-Routing-Zurückdrehen: targetId für Nummern = Endpoint-ID, Kanal-Nummern deployed = `HI_ITI_CHANNEL` + Kanal-UUID (Muster an unangetasteten Devices ablesen).

## 5. Während und nach dem Test

- Alle vom User gelieferten Infos und alle Missteps **sammeln** (Notizfile), danach die Cookbooks aktualisieren (service-seitig: Repo-Skill/AGENTS.md; account-seitig: `~/dev/me/ai-playground-account/AGENTS.md` + `inventory/` refresh). Das hält den Autonomie-Grad aktuell.
- Cleanup-Sektion des Service-Cookbooks vollständig abarbeiten: Routings reverten, baresip-AORs unregister (auch fehlgeschlagene Varianten), Webhook-Stubs/Tunnels killen, lokalen Service stoppen, Inventory auffrischen.
