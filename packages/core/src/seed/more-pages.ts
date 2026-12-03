import type { SeedPage } from "./pages.ts";

/**
 * Second set of demo pages: German and English side by side (as in many German companies), long reference
 * pages whose answers sit in the middle, error codes, product names and abbreviations, and pages that are
 * close to each other on purpose. The search evaluation (`search/eval-cases.ts`) is written against them.
 */
export const MORE_PAGES: SeedPage[] = [
  // Engineering ---------------------------------------------------------------
  {
    key: "eng-postmortem-broker",
    space: "engineering",
    parent: "eng-oncall",
    title: "Postmortem: MQTT broker outage on 14 October",
    author: "jonas",
    daysAgo: 33,
    body: `**Severity:** P1. **Duration:** 3 hours 40 minutes. **Author:** Jonas Becker. Blameless, as always.

## Summary

On 14 October between 01:10 and 04:50 CET, 61 robots in nine greenhouses stopped sending telemetry and 23 of them paused
picking. The broker that receives robot telemetry ran out of disk space and refused new sessions. Growers in the
Westland region lost roughly one night of picking on four sites.

## Timeline

| Time (CET) | What happened |
| --- | --- |
| 00:40 | Broker disk at 95%. The alert \`BrokerDiskHigh\` fired but was routed to a muted channel. |
| 01:10 | Disk full. New MQTT sessions are refused; robots fall back to buffering. |
| 01:55 | First P1 ticket from a grower: robots amber, dashboard shows them offline. |
| 02:05 | Support pages the Fleet on-call engineer. |
| 02:30 | On-call finds the full disk. Deleting old logs frees 4 GB, which is gone again in ten minutes. |
| 03:20 | Root cause found: retained messages from a misconfigured test topic. |
| 04:10 | Test topic purged, retention fixed, broker restarted. |
| 04:50 | All robots reconnected and picking. |

## Root cause

A test client in the staging fleet published retained messages with full camera thumbnails to a production topic,
\`fern/+/debug/frames\`. Retained messages are kept forever by design, so every reconnect of every robot made the broker
store another copy. Over three weeks this filled the 200 GB data volume.

Two things made it worse. The disk alert went to a channel that had been muted during a migration in September, and the
robots' fallback was to pause picking when their telemetry buffer reached 90%, which is stricter than it needs to be.

## What went well

- Support recognised the pattern after the second ticket and escalated as P1 straight away.
- The on-call engineer called growers proactively, which customers mentioned positively afterwards.

## Action items

| Action | Owner | Due |
| --- | --- | --- |
| Deny retained messages on \`debug\` topics at the broker ACL | Fleet squad | 28 October, done |
| Route \`BrokerDiskHigh\` to the paging policy, not to chat | Jonas | 21 October, done |
| Robots keep picking when the telemetry buffer is full; drop the oldest data instead | Fleet squad | Release 3.14 |
| Add broker disk usage to the weekly on-call handover | On-call | From 21 October |
| Write a runbook for a full broker disk | Fleet squad | 15 November |

## Lessons

Retained messages are a sharp tool. Nobody should publish retained messages outside the \`fern/+/state\` topics, and the
broker now enforces that.`,
  },
  {
    key: "eng-observability",
    space: "engineering",
    parent: "eng-platform",
    title: "Monitoring and alerts",
    author: "jonas",
    daysAgo: 17,
    body: `We use Prometheus for metrics, Loki for logs and Grafana for dashboards. Alerts go through Alertmanager to the
paging tool when they need a human now, and to the fleet-alerts channel otherwise.

## Dashboards worth knowing

- **Fleet overview**: robots online, picking, charging and stopped, per country.
- **Broker**: sessions, message rate, queue depth and disk usage of the telemetry broker.
- **Release rollout**: which ring each robot is in and its software version.

## Alerts that page

| Alert | Fires when | First thing to check |
| --- | --- | --- |
| \`FleetAgentOffline\` | More than 10% of a site's robots stop reporting for 15 minutes | The site's Wi-Fi status in the dashboard |
| \`BrokerDiskHigh\` | Broker data volume above 85% | Retained messages and the retention settings |
| \`BrokerQueueDepthHigh\` | More than 50,000 undelivered messages | Whether the ingest service is running |
| \`SafetyStopSpike\` | Five or more red safety stops at one site within an hour | Call the site contact before anything else |

## Adding an alert

Every new paging alert needs a runbook link in its annotations and a named owner. Alerts without a runbook are
rejected in review. Test the rule against last week's data with \`make alert-test\` before merging.`,
  },
  {
    key: "eng-rust",
    space: "engineering",
    parent: "eng-how-we-work",
    title: "Rust service guidelines",
    author: "ines",
    daysAgo: 26,
    body: `Most robot-side services are written in Rust. These guidelines keep them consistent.

## Toolchain

- We pin the toolchain in \`rust-toolchain.toml\`; bump it once per quarter in a dedicated pull request.
- \`cargo clippy -- -D warnings\` must pass. Do not silence a lint without a comment explaining why.
- Format with \`cargo fmt\`; CI rejects unformatted code.

## Errors

Use \`thiserror\` for error types in libraries and \`anyhow\` only in binaries. Never \`unwrap()\` in code that runs on a
robot; use \`expect\` with a message in tests only.

## Async

Services use the \`tokio\` runtime with a single-threaded scheduler on the robot, because the edge module has few cores
and predictable latency matters more than throughput. Blocking calls go through \`spawn_blocking\`.

## Logging

Log with \`tracing\`. Every log line on a robot carries the robot id and the row, so a grower's complaint can be traced
back in Loki.`,
  },
  {
    key: "eng-glossary",
    space: "engineering",
    title: "Glossary",
    author: "jonas",
    daysAgo: 48,
    body: `Abbreviations and terms you will hear in the first weeks.

| Term | Meaning |
| --- | --- |
| ADR | Architecture decision record, see [architecture decisions](page:eng-adrs) |
| BMS | Battery management system, the board that watches the robot's battery cells |
| Calyx | The green crown on top of a tomato; the cut is made 1 cm above it |
| HIL | Hardware-in-the-loop test rig: a real arm and camera head driven by simulated greenhouses |
| KTLO | Keep the lights on: maintenance work that is not part of a squad's focus |
| OTA | Over-the-air update, how new software reaches the robots (see [release process](page:eng-release)) |
| Ring | A group of robots that receives an update at the same time |
| RMA | Return merchandise authorisation: sending a broken part back for repair or replacement |
| Row report | The nightly summary per greenhouse row: fruit picked, skipped and damaged |
| Safety stop | The safety microcontroller stopped the arm; the status light turns red |
| SoC | State of charge of the battery, in percent |`,
  },

  // Support -------------------------------------------------------------------
  {
    key: "support-error-codes",
    space: "support",
    title: "Fehlercodes des Fern-3",
    author: "ines",
    daysAgo: 9,
    body: `Diese Seite listet die Fehlercodes, die das Grower-Dashboard und das Display am Roboter anzeigen. Der erste Buchstabe
sagt, welches Teilsystem betroffen ist: **E** für Elektrik und Antrieb, **V** für Vision, **M** für Motion, **S** für
Safety, **N** für Netzwerk.

## Antrieb und Energie

| Code | Bedeutung | Was der Support tut |
| --- | --- | --- |
| E101 | Akku unter 10 % außerhalb der Ladestation | Grower bitten, den Roboter zur Station zu schieben; Ladekontakte prüfen |
| E104 | Ladestation liefert keinen Strom | Sicherung der Station prüfen lassen, sonst Techniker einplanen |
| E117 | Radmotor blockiert | Schiene auf Blätter oder Kisten prüfen; danach *Reihe fortsetzen* |
| E122 | Akku zu warm (über 55 °C) | Roboter 30 Minuten pausieren lassen; tritt es wieder auf: RMA für den Akku |

## Vision

| Code | Bedeutung | Was der Support tut |
| --- | --- | --- |
| V201 | Kamera verschmutzt oder beschlagen | Grower bittet, die Kameraköpfe mit dem Tuch aus dem Wartungsset zu reinigen |
| V214 | Hyperspektralkamera antwortet nicht | Roboter neu starten; bleibt der Fehler, RMA für den Kamerakopf |
| V230 | Reifebewertung unsicher (Konfidenz dauerhaft unter 0,5) | Schwellenwerte mit dem Grower prüfen; oft falsches Licht im Gewächshaus |

## Motion

| Code | Bedeutung | Was der Support tut |
| --- | --- | --- |
| M305 | Arm erreicht Zielposition nicht | Greifer auf Pflanzenreste prüfen; Kalibrierung über das Dashboard starten |
| M317 | Schneidklinge stumpf | Klingenwechsel nach Anleitung im Wartungsset; Klingen kosten 12 Euro |
| M340 | Planer findet keinen Pfad (wiederholt) | Normal bei sehr dichten Pflanzen; nur eskalieren, wenn mehr als 20 % übersprungen werden |

## Safety

| Code | Bedeutung | Was der Support tut |
| --- | --- | --- |
| S401 | Person im Arbeitsbereich erkannt | Kein Fehler: der Roboter fährt weiter, sobald der Bereich frei ist |
| S410 | Not-Aus gedrückt | Grower prüft, dass niemand am Arm ist, und entriegelt den Not-Aus |
| S422 | Sicherheitscontroller meldet Selbsttestfehler | **Nicht aus der Ferne zurücksetzen.** Sofort als P1 eskalieren |

## Netzwerk

| Code | Bedeutung | Was der Support tut |
| --- | --- | --- |
| N501 | Kein WLAN | Roboter pflückt weiter und lädt Daten später hoch; nur bei mehr als 24 Stunden handeln |
| N508 | Broker nicht erreichbar | Status des Brokers im Monitoring prüfen; bei mehreren Standorten Fleet-On-Call informieren |

> [!TIP]
> Steht ein Code nicht auf dieser Seite, notiere ihn im Ticket und frage im Support-Kanal. Wir ergänzen die Seite.`,
  },
  {
    key: "support-rma",
    space: "support",
    title: "Ersatzteile und RMA-Prozess",
    author: "ines",
    daysAgo: 14,
    body: `Defekte Teile tauschen wir aus, ohne dass der Grower etwas bezahlt, solange der Mietvertrag läuft.

## Wann ein RMA nötig ist

Ein RMA (Rücksendung zur Reparatur oder zum Austausch) wird eröffnet, wenn ein Teil nach den Schritten aus den
[Fehlercodes](page:support-error-codes) weiter ausfällt. Typische Teile sind Akkus, Kameraköpfe, Greifer und Ladestationen.

## Ablauf

1. Im CRM am Ticket ein RMA anlegen, mit Roboter-ID, Teil und Fehlercode.
2. Das Lager in Utrecht verschickt das Ersatzteil noch am selben Tag, wenn das RMA vor 14 Uhr angelegt ist.
3. Der Grower tauscht Akkus und Greifer selbst; Kameraköpfe und Ladestationen tauscht ein Techniker.
4. Das defekte Teil geht im Karton des Ersatzteils zurück. Das Rücksendeetikett liegt bei.

## Lieferzeiten

| Land | Lieferung |
| --- | --- |
| Niederlande, Belgien | nächster Werktag |
| Deutschland, Dänemark | 1–2 Werktage |
| Spanien, Schweden | 2–3 Werktage |

> [!IMPORTANT]
> Kameraköpfe sind kalibriert und teuer. Nie ohne Rücksprache mit dem Fleet-Team einen zweiten Kamerakopf schicken.`,
  },
  {
    key: "support-dashboard",
    space: "support",
    title: "Grower dashboard guide",
    author: "ines",
    daysAgo: 18,
    body: `The grower dashboard is what our customers see every morning. Support should know it as well as they do. This guide
walks through every screen in the order growers usually meet them.

## Signing in

Growers sign in at dashboard.fernhill.example with the email we registered during onboarding. Each greenhouse has one
admin, usually the head grower, who can invite colleagues.

## Map view

The map shows every row of the greenhouse with the robots on it. A robot's colour matches its status light: green is
picking, amber is waiting, red is a safety stop, grey is charging or offline. Clicking a robot opens its detail panel
with battery level, current row and the last ten events.

## Row reports

Every morning at 06:00 local time the dashboard publishes a row report for the night: fruit picked, fruit skipped and
fruit damaged per row, with the reasons for skipping. Growers use it to plan the morning crew. A high skip rate in one
row usually means the plants there are too dense or the ripeness threshold is too strict.

## Ripeness thresholds

Growers set the ripeness threshold per crop and variety, from 0 (pick everything) to 1 (pick only fully ripe fruit). A
change applies from the next picking run. We recommend changing it in steps of 0.05 and comparing two row reports
before changing it again.

## Exporting harvest data

Growers can export the row reports as CSV for any date range from the *Reports* tab, using the *Export* button at the
top right. The export includes one line per row and night, with picked, skipped and damaged counts and the average
ripeness score. Exports longer than one season are emailed instead of downloaded, because they can take a few minutes.
Many growers feed this file into their own yield planning spreadsheet.

## Alerts and notifications

Growers choose who gets a text message when a robot stops. By default only the site contact is notified, and only for
red safety stops. Amber stops are shown in the dashboard but do not send messages, because they usually clear
themselves.

## Managing users

The greenhouse admin can invite and remove users under *Settings › People*. There are two roles: *viewer* sees the map
and reports, *operator* can also resume rows and change thresholds. We never create dashboard users on a grower's
behalf without an email from their admin.

## When the dashboard is down

If growers cannot reach the dashboard, the robots keep picking. Check the status page and tell growers so. The row
report for the night is published as soon as the dashboard is back.`,
  },
  {
    key: "support-battery",
    space: "support",
    title: "Battery and charging dock",
    author: "jonas",
    daysAgo: 23,
    body: `Each Fern-3 carries a 48 V lithium iron phosphate battery with its own battery management system (BMS). A full charge
lasts eight hours of picking and takes 90 minutes at the dock.

## How charging works

At the end of each row, the robot checks its state of charge. Below 25% it drives to the nearest dock instead of starting
the next row. The dock's contacts sit on the heating rail; the robot aligns itself with two guide plates.

## Common problems

- **Robot stops short of the dock.** Usually dirt on the guide plates. Ask the grower to wipe them; the error is E104 if
  the dock itself has no power.
- **Charging takes much longer than 90 minutes.** The battery may be too warm. Charging slows down above 45 °C and
  stops at 55 °C (error E122).
- **Battery drains in under five hours.** Ask for the last three row reports. If the robot picked normally, open an RMA
  for the battery; cells lose capacity after about 3,000 cycles.

## Storing robots off-season

Robots that are stored for more than a month should be left at 50% charge, not full, in a frost-free room. The BMS
wakes once a week to check the cells.`,
  },
  {
    key: "support-gdpr",
    space: "support",
    title: "Datenschutzanfragen von Kunden",
    author: "mara",
    daysAgo: 37,
    body: `Kunden und ihre Mitarbeitenden können nach der DSGVO Auskunft, Berichtigung oder Löschung ihrer Daten verlangen.
Der Support nimmt solche Anfragen an, beantwortet sie aber nie allein.

## Welche Daten wir haben

- Kontaktdaten der Ansprechpartner im CRM.
- Benutzerkonten im Grower-Dashboard.
- Kamerabilder aus den Gewächshäusern, nur von Growern, die der Datensammlung zugestimmt haben. Personen werden auf den
  Bildern automatisch unkenntlich gemacht.

## Ablauf

1. Anfrage im Ticket als *Datenschutz* markieren und an privacy@fernhill.example weiterleiten.
2. Der Datenschutzbeauftragte bestätigt dem Kunden den Eingang innerhalb von drei Werktagen.
3. Die Antwort geht spätestens nach einem Monat raus. Löschungen im CRM und im Dashboard erledigt das Fleet-Team.

> [!WARNING]
> Gib am Telefon keine Auskunft über gespeicherte Daten. Wir müssen erst prüfen, wer anfragt.`,
  },

  // People --------------------------------------------------------------------
  {
    key: "people-travel",
    space: "people",
    title: "Reisekosten und Spesen",
    author: "ines",
    daysAgo: 29,
    body: `Diese Regeln gelten für alle Dienstreisen, egal von welchem Standort aus. Im Zweifel: so reisen, als wäre es das
eigene Geld.

## Anreise

- Bahn ist der Standard, in der zweiten Klasse. Ab vier Stunden Fahrzeit darf erste Klasse gebucht werden.
- Flüge nur, wenn die Bahnfahrt länger als sechs Stunden dauert, und immer in Economy.
- Mietwagen nur für Besuche bei Growern ohne Bahnanschluss. Kilometergeld für das eigene Auto: 0,30 Euro pro Kilometer.

## Übernachtung

Hotels bis 150 Euro pro Nacht, in Amsterdam, München und Stockholm bis 190 Euro. Buche über das Reiseportal, dann
zahlt Fernhill direkt.

## Verpflegung

Für Reisen innerhalb Deutschlands gilt die Tagespauschale: 28 Euro für volle Tage, 14 Euro für An- und Abreisetage.
In anderen Ländern gelten die Sätze des Finanzamts für das jeweilige Land. Wird ein Essen bezahlt, etwa vom Kunden,
sinkt die Pauschale.

## Abrechnung

Belege innerhalb von 30 Tagen nach der Reise im Spesen-Tool hochladen. Fotos reichen, Originale müssen nicht
aufbewahrt werden. Die Erstattung kommt mit dem nächsten Gehalt.`,
  },
  {
    key: "people-expenses",
    space: "people",
    title: "Expense claims",
    author: "ines",
    daysAgo: 12,
    body: `Paid for something work-related with your own money? Claim it back in the expense tool. Travel has its own rules on
the [travel page](page:people-travel).

## What you can claim

- Work equipment under 100 euros, such as a cable or a headset.
- Books and courses from your [learning budget](page:people-learning).
- Team lunches approved by your manager, up to 25 euros per person.

## How

1. Take a photo of the receipt in the expense app, or forward an emailed invoice to expenses@fernhill.example.
2. Pick the category and add one line on what it was for.
3. Your manager approves it, usually within a few days.

Claims are paid with your next salary if they are approved by the 20th of the month. Company cards are available for
people who spend more than 500 euros a month on behalf of Fernhill; ask Finance.`,
  },
  {
    key: "people-hours",
    space: "people",
    title: "Arbeitszeit und Überstunden",
    author: "ines",
    daysAgo: 41,
    body: `Eine volle Stelle hat 40 Stunden pro Woche. Wann du arbeitest, stimmst du mit deinem Team ab; Kernzeit ist
dienstags und donnerstags von 10 bis 15 Uhr.

## Zeiterfassung

Alle erfassen ihre Arbeitszeit im HR-System, auch im Homeoffice. Es reicht, Beginn, Ende und Pausen einmal pro Tag
einzutragen.

## Überstunden

Überstunden sind die Ausnahme. Sie werden vorher mit der Führungskraft abgesprochen und innerhalb von drei Monaten in
Freizeit ausgeglichen. Eine Auszahlung gibt es nur in Absprache mit dem People-Team.

## Nachtarbeit in der Erntezeit

Techniker, die nachts beim Grower sind, bekommen einen Zuschlag von 25 % für jede Stunde zwischen 22 und 6 Uhr. Nach
einer Nacht beim Grower beginnt der nächste Arbeitstag frühestens elf Stunden später.`,
  },
  {
    key: "people-reviews",
    space: "people",
    title: "Feedback and performance reviews",
    author: "mara",
    daysAgo: 55,
    body: `We talk about how things are going all the time, and once every half year we write it down.

## The review cycle

Reviews happen in April and October. Each person writes a one-page self-review, their manager adds theirs, and both
meet for an hour. Peer feedback is optional: pick up to three colleagues.

## Salary

Salary changes are decided once a year, in October, based on the salary bands for each role. Bands are published on
the People space for everyone to read. Nobody negotiates their salary outside the bands.

## Promotions

A promotion is proposed by the manager with a short case: examples of work at the next level over at least six months.
The leadership team reviews all cases together in the October calibration.`,
  },
  {
    key: "people-hiring",
    space: "people",
    title: "Hiring and interviews",
    author: "ines",
    daysAgo: 22,
    body: `Every hire is a team decision. The hiring manager owns the process; the People team runs it.

## Stages

1. **Screening call** (30 minutes) with the People team: motivation, salary range, notice period.
2. **Hiring manager interview** (one hour).
3. **Work sample**: a paid half-day task, the same for every candidate in a role. For engineers it is a small change to
   the simulator, done in our office or remotely.
4. **Team interview** with two future colleagues.

## Scorecards

Every interviewer fills in the scorecard within 24 hours, before talking to the others. That keeps opinions independent.
We decide in one debrief meeting, and the hiring manager makes the call.

## Referrals

Refer someone and get 1,500 euros once they pass their probation period.`,
  },
  {
    key: "people-office-utrecht",
    space: "people",
    title: "Office Utrecht",
    author: "ines",
    daysAgo: 60,
    body: `Our main office is at Kanaalweg 18, Utrecht, a ten-minute bike ride from Utrecht Centraal.

## Getting in

Your badge opens the front door from 07:00 to 21:00. Outside those hours, ring the security desk. Visitors sign in at
reception, and someone from Fernhill picks them up.

## Rooms

The meeting rooms are named after herbs: Basil (12 people, with a screen), Thyme and Sage (four people each) and the
phone booths Dill and Mint. Book them in the calendar.

## Parking and bikes

There are eight car parking spaces, first come, first served, and two with chargers for electric cars. The bike shed
is behind the building.

## Test greenhouse

The test greenhouse with four robots is next to the office. Closed shoes are required, and you sign in on the list at
the door so we know who is inside.`,
  },

  // Sales ---------------------------------------------------------------------
  {
    key: "sales-hofmann",
    space: "sales",
    title: "Kunde: Gärtnerei Hofmann",
    author: "mara",
    daysAgo: 6,
    body: `Familienbetrieb in Straelen am Niederrhein, Tomaten und Paprika auf 9 Hektar unter Glas. Kunde seit März 2025.

## Vertrag

- Paket **Season** mit 12 Robotern, Laufzeit bis Ende Oktober 2027.
- 8 % Rabatt für die Zusage über zwei Saisons, von Mara genehmigt.
- Vertragliche Reaktionszeit wie im Standard: P1 innerhalb von 15 Minuten.

## Ansprechpartner

- Klaus Hofmann, Inhaber: Vertrag und Preise.
- Sabine Krüger, Leitung Anbau: Reifeschwellen, Zeilenberichte, tägliche Fragen.

## Stand

Die Pflückleistung liegt bei Tomaten bei 93 % des Plans; Paprika ist schwieriger, weil die Pflanzen sehr dicht stehen
(viele M340-Meldungen). Hofmann überlegt, für 2027 auf 18 Roboter zu erweitern, wenn die Paprika-Ergebnisse besser
werden. Nächster Termin: Saisonrückblick im Januar.`,
  },
  {
    key: "sales-competitors",
    space: "sales",
    title: "Competitor overview",
    author: "mara",
    daysAgo: 19,
    body: `What growers compare us with, and what to say. Stay factual; never criticise a competitor's product.

## PickWise Tomato

Sells robots outright instead of renting them, at roughly 180,000 euros per unit. Strong in Spain. Their robots need a
dedicated rail system, which most of our growers do not want to install.

## Agrobot Harvest X

A large platform for strawberries in open fields. Rarely relevant for greenhouses, but growers who also have open fields
ask about it.

## Human picking crews

Our real competitor. Seasonal crews cost growers 18 to 24 euros per hour including agency fees, and are increasingly hard
to find. Use the comparison from [handling common objections](page:sales-objections).`,
  },
  {
    key: "sales-quote",
    space: "sales",
    title: "Angebot erstellen",
    author: "mara",
    daysAgo: 11,
    body: `Angebote entstehen im CRM, nie in Word. So bleiben Preise und Rabatte nachvollziehbar.

## Schritte

1. Im CRM die Opportunity öffnen und *Angebot anlegen* wählen.
2. Paket und Anzahl der Roboter eintragen; der Preis kommt automatisch aus der [Preisliste](page:sales-pricing).
3. Rabatt bis 10 % selbst eintragen. Mehr braucht Maras Freigabe, die im CRM angefragt wird.
4. Das PDF geht direkt aus dem CRM an den Kunden, auf Deutsch oder Englisch.

## Gültigkeit

Angebote gelten 30 Tage. Läuft ein Angebot in der Erntesaison aus, verlängere es lieber, als ein neues zu erstellen.`,
  },
  {
    key: "sales-events",
    space: "sales",
    title: "Trade fairs and events 2027",
    author: "mara",
    daysAgo: 8,
    body: `Where we show Fern next year. Book travel early: hotels near the fairs sell out months ahead.

| Event | Where | When | Who goes |
| --- | --- | --- | --- |
| Fruit Logistica | Berlin | 3–5 February | Mara, Theo |
| GreenTech | Amsterdam | 8–10 June | Sales, two engineers, one robot |
| IPM Essen | Essen | 26–29 January | Theo |
| Elmia Garden | Jönköping | 14–16 September | Lund team |

## Booth robot

At GreenTech we run a live robot on a short rail with artificial plants. The robot travels in its transport case;
ask the Fleet squad six weeks ahead so they can prepare a demo build.`,
  },

  // IT & Security (private) ---------------------------------------------------
  {
    key: "it-vpn",
    space: "it",
    title: "VPN setup",
    author: "jonas",
    daysAgo: 15,
    body: `You need the VPN for the simulator cluster, the fleet dashboard admin pages and the HR system from outside the
office. Everything else works without it.

## macOS

1. Install *WireGuard* from the App Store.
2. Open the IT portal, choose *Devices › VPN profile* and download the profile for your laptop.
3. Import the profile in WireGuard and switch it on.

## Windows

1. Install WireGuard from the software centre, not from the website.
2. Download your profile from the IT portal as above and import it.
3. Allow the network prompt; choose *private network*.

## Linux

Install \`wireguard-tools\` from your distribution and copy the profile to \`/etc/wireguard/fernhill.conf\`. Start it with
\`sudo wg-quick up fernhill\`.

## Troubleshooting

- **"Handshake did not complete"**: your profile has expired. Profiles last 90 days; download a new one.
- **Connected, but nothing loads**: another VPN (for example from a customer) is active. Switch it off.
- **Slow in hotels**: some hotel networks throttle UDP. Use the fallback profile *fernhill-tcp* from the same page.

Profiles are personal. Never share yours, and never install it on a private device.`,
  },
  {
    key: "it-password",
    space: "it",
    title: "Passwort vergessen oder Konto gesperrt",
    author: "jonas",
    daysAgo: 27,
    body: `Dein Fernhill-Konto ist dein Microsoft-Arbeitskonto. Ein neues Passwort setzt du selbst, ohne IT.

## Passwort zurücksetzen

1. Auf passwort.fernhill.example *Passwort vergessen* wählen.
2. Mit der Authenticator-App bestätigen.
3. Ein neues Passwort mit mindestens 14 Zeichen wählen.

## Konto gesperrt

Nach zehn falschen Versuchen wird das Konto für 30 Minuten gesperrt. Warte die Zeit ab oder ruf die IT-Hotline an.

## Neues Handy

Hast du das Handy mit der Authenticator-App verloren oder gewechselt, kann nur die IT die Anmeldung zurücksetzen. Komm
mit deinem Ausweis vorbei oder melde dich per Videoanruf; am Telefon allein setzen wir nichts zurück.`,
  },
  {
    key: "it-phishing",
    space: "it",
    title: "Phishing and suspicious email",
    author: "jonas",
    daysAgo: 31,
    body: `Most attacks on companies like ours start with an email. You will not be blamed for clicking; you will be thanked for
reporting.

## Warning signs

- Urgency: "your account will be closed today", "the CEO needs gift cards now".
- A sender name you know with an address you do not.
- A sign-in page that asks for your password after you clicked a link.
- Invoices from suppliers we do not use, or changed bank details from ones we do.

## What to do

Use the *Report phishing* button in Outlook. It sends the email to the security team and removes it from your inbox. If
you already entered your password, change it right away (see [password reset](page:it-password)) and tell the security
channel.

> [!IMPORTANT]
> Finance never changes a supplier's bank details because of an email alone. They call the supplier on a number we
> already have.`,
  },
  {
    key: "it-software",
    space: "it",
    title: "Software requests and licences",
    author: "jonas",
    daysAgo: 36,
    body: `Need a tool that is not on your laptop? Request it in the IT portal under *Software*.

## Approved without asking

Free tools from the software centre install without approval. Paid tools under 20 euros per month need your manager's
approval in the portal.

## Needs a review

Any tool that stores company or customer data outside our systems (for example an online whiteboard or an AI assistant)
needs a short security review first. IT answers within a week.

## Licences

Licences are assigned to people, not laptops. When you leave a team or stop using a tool, release the licence in the
portal so someone else can use it.`,
  },
];
