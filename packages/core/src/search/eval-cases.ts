import { createHash } from "node:crypto";
import type { SearchArea } from "./scope.ts";

/**
 * Retrieval questions against the demo workspace (`seed/`), phrased the way employees and AI assistants ask.
 *
 * - `paraphrase`: no or almost no words shared with the page.
 * - `exact`: error codes, product names, commands, abbreviations.
 * - `typo`, `keyword` (one to three words), `long` (a whole situation in one question).
 * - `deep`: the answer is in the middle of a long page; `answer` must appear in a returned passage.
 * - `private`: Mara's own notes and Claude's memory of her.
 * - `none`: the wiki does not answer it (for the caller); `expect` is empty.
 * - `colloquial`: short everyday questions about the company's central topics, written without looking at the
 *   pages first (some have no answer). Reported on its own: it is the closest to what people actually type.
 *
 * `lang` is query language > page language. About a third of the cases are held out (`splitOf`) and are not
 * looked at one by one while tuning.
 */
export type Category =
  | "paraphrase"
  | "exact"
  | "typo"
  | "keyword"
  | "long"
  | "deep"
  | "private"
  | "none"
  | "colloquial";
export type LangPair = "en>en" | "de>en" | "en>de" | "de>de";
export type EvalUser = "mara" | "theo";

export type EvalCase = {
  query: string;
  category: Category;
  lang: LangPair;
  /** Titles that count as a correct answer; empty for `none`. */
  expect: string[];
  /** Text (case-insensitive) that one of the returned passages of an expected page should contain. */
  answer?: string;
  as?: EvalUser;
  scope?: SearchArea;
  /** Forces the split, for cases that were looked at while tuning (they must stay on the dev side). */
  split?: "dev";
};

/** Pages of other people that must never show up for Mara (Jonas's private notes). */
export const FORBIDDEN_FOR_MARA = ["Salary review thoughts", "Rollout plan for the new safety firmware"];

const T = {
  stalled: "Troubleshooting a stalled robot",
  timeOff: "Time off and holidays",
  laptop: "Laptop lost or stolen",
  release: "Release process",
  oncall: "On-call rotation",
  pricing: "Pricing and packaging",
  objections: "Handling common objections",
  setup: "Development setup",
  adr: "ADR 012: Move robot telemetry to MQTT",
  incident: "Security incident response plan",
  sla: "Ticket priorities and SLAs",
  learning: "Learning budget",
  remote: "Remote and hybrid work",
  perception: "Perception stack",
  escalation: "Escalation to engineering",
  firstWeek: "Your first week",
  welcome: "Welcome to Fernhill",
  benefits: "Benefits overview",
  whosWho: "Who's who",
  codeReview: "Code review guidelines",
  motion: "Motion planning",
  platform: "Fern-3 platform overview",
  howWeWork: "How we work",
  pitch: "Our pitch in one page",
  custOnboarding: "Customer onboarding checklist",
  access: "Access and accounts",
  postmortem: "Postmortem: MQTT broker outage on 14 October",
  monitoring: "Monitoring and alerts",
  rust: "Rust service guidelines",
  glossary: "Glossary",
  errors: "Fehlercodes des Fern-3",
  rma: "Ersatzteile und RMA-Prozess",
  dashboard: "Grower dashboard guide",
  battery: "Battery and charging dock",
  gdpr: "Datenschutzanfragen von Kunden",
  travel: "Reisekosten und Spesen",
  expenses: "Expense claims",
  hours: "Arbeitszeit und Überstunden",
  reviews: "Feedback and performance reviews",
  hiring: "Hiring and interviews",
  office: "Office Utrecht",
  hofmann: "Kunde: Gärtnerei Hofmann",
  competitors: "Competitor overview",
  quote: "Angebot erstellen",
  events: "Trade fairs and events 2027",
  vpn: "VPN setup",
  password: "Passwort vergessen oder Konto gesperrt",
  phishing: "Phishing and suspicious email",
  software: "Software requests and licences",
  // Mara's private space
  boardPrep: "Board meeting prep, Q1",
  oneOnOneJonas: "1:1 Jonas",
  oneOnOneInes: "1:1 Ines",
  ideas: "Ideas for 2027",
  hofmannCall: "Telefonat Hofmann, Erweiterung 2027",
  memRole: "Mara: role and responsibilities",
  memAnswers: "Answer and writing preferences",
  memBoard: "Board reporting format",
  memPricing: "Ongoing: orchard tier pricing change",
  memCadence: "Decision: release cadence stays weekly for now",
  memTravel: "Mara: travel preferences",
  memValencia: "Valencia office idea: where it stands",
};

type Options = Pick<EvalCase, "answer" | "as" | "scope" | "split">;
const c = (
  category: Category,
  lang: LangPair,
  query: string,
  expect: string[],
  options: Options = {},
): EvalCase => ({ query, category, lang, expect, ...options });

export const CASES: EvalCase[] = [
  // Paraphrases ---------------------------------------------------------------
  c("paraphrase", "en>en", "What do I do when a robot stops moving?", [T.stalled]),
  c("paraphrase", "en>en", "How many vacation days do I get per year?", [T.timeOff], { answer: "28 days" }),
  c("paraphrase", "en>en", "My notebook got stolen on the train", [T.laptop]),
  c("paraphrase", "en>en", "How do we get a new software version onto the robots?", [T.release]),
  c("paraphrase", "en>en", "Who answers alerts at night?", [T.oncall, T.monitoring]),
  c("paraphrase", "en>en", "How much does it cost to rent a robot?", [T.pricing]),
  c("paraphrase", "en>en", "The customer thinks we are too pricey", [T.objections]),
  c("paraphrase", "en>en", "Why are we switching robot telemetry to a message broker?", [T.adr]),
  c("paraphrase", "en>en", "Somebody may have leaked customer data", [T.incident]),
  c("paraphrase", "en>en", "How quickly must we reply to an urgent ticket?", [T.sla]),
  c("paraphrase", "en>en", "Can I work from home?", [T.remote]),
  c("paraphrase", "en>en", "How does the robot recognise ripe fruit?", [T.perception]),
  c("paraphrase", "en>en", "What happens on my first day?", [T.firstWeek, T.welcome]),
  c("paraphrase", "en>en", "Do I get paid extra for being on call?", [T.benefits], { answer: "350 euros" }),
  c("paraphrase", "en>en", "What happened when the telemetry server's storage filled up?", [T.postmortem]),
  c("paraphrase", "en>en", "I got an email asking me to buy gift cards for the CEO", [T.phishing]),
  c("paraphrase", "en>en", "How do I connect to the company network from a hotel?", [T.vpn]),
  c("paraphrase", "en>en", "Which robot problems wake someone up at night?", [T.monitoring, T.oncall]),
  c("paraphrase", "en>en", "How long does a robot run before it needs to recharge?", [T.battery, T.platform]),
  c("paraphrase", "en>en", "Can I get my money back for a headset I bought?", [T.expenses]),
  c("paraphrase", "en>en", "When do we talk about raises?", [T.reviews]),
  c("paraphrase", "en>en", "What does the recruiting process look like for candidates?", [T.hiring]),
  c("paraphrase", "en>en", "Where can I leave my car when I come to the office?", [T.office]),
  c("paraphrase", "en>en", "Who else sells harvesting robots?", [T.competitors]),
  c("paraphrase", "en>en", "Which conferences are we exhibiting at next year?", [T.events]),
  c("paraphrase", "en>en", "I need a new design tool installed on my laptop", [T.software]),
  c("paraphrase", "en>en", "How should I handle failures in code that runs on the robot?", [T.rust]),
  c("paraphrase", "en>en", "How do growers download their harvest numbers?", [T.dashboard], {
    answer: "export",
  }),
  c("paraphrase", "en>en", "What should I do in the first hour after discovering a breach?", [T.incident]),
  c("paraphrase", "en>en", "How big should a pull request be?", [T.codeReview], { answer: "400" }),
  c("paraphrase", "en>en", "How fast may the arm move when someone is standing close?", [T.motion], {
    answer: "1 m/s",
  }),
  c("paraphrase", "en>en", "Who should I ask about time off?", [T.whosWho, T.timeOff]),
  c("paraphrase", "en>en", "How do I give a colleague at a farm access to the dashboard?", [T.dashboard], {
    answer: "Settings › People",
  }),
  c("paraphrase", "en>en", "Can growers get a text when a robot halts?", [T.dashboard], {
    answer: "text message",
  }),
  c("paraphrase", "en>en", "What is our elevator pitch?", [T.pitch]),
  c("paraphrase", "en>en", "What happens in the weeks before a new grower goes live?", [T.custOnboarding]),
  c("paraphrase", "en>en", "Where are the rules for business trips?", [T.travel]),
  c("paraphrase", "de>en", "Wie beantrage ich Urlaub?", [T.timeOff]),
  c("paraphrase", "de>en", "Was tun, wenn mein Laptop gestohlen wurde?", [T.laptop]),
  c("paraphrase", "de>en", "Wie richte ich meinen Rechner für die Entwicklung ein?", [T.setup]),
  c("paraphrase", "de>en", "Wie viel Geld bekomme ich für Weiterbildung?", [T.learning]),
  c("paraphrase", "de>en", "Wann gebe ich ein Problem an die Entwickler weiter?", [T.escalation]),
  c("paraphrase", "de>en", "Darf ich von zu Hause arbeiten?", [T.remote]),
  c("paraphrase", "de>en", "Wer hat nachts Bereitschaft?", [T.oncall]),
  c("paraphrase", "de>en", "Was kostet ein Roboter im Monat?", [T.pricing], { answer: "1,950" }),
  c("paraphrase", "de>en", "Wie komme ich von unterwegs ins Firmennetz?", [T.vpn]),
  c("paraphrase", "de>en", "Was mache ich mit einer verdächtigen E-Mail?", [T.phishing]),
  c("paraphrase", "de>en", "Wie lange hält der Akku eines Roboters?", [T.battery, T.platform]),
  c("paraphrase", "de>en", "Wie läuft ein Bewerbungsprozess bei uns ab?", [T.hiring]),
  c("paraphrase", "de>en", "Wann gibt es Gehaltserhöhungen?", [T.reviews], { answer: "October" }),
  c("paraphrase", "de>en", "Wie kommt neue Software auf die Roboter?", [T.release]),
  c("paraphrase", "de>en", "Wo genau ist unser Büro in Utrecht?", [T.office], { answer: "Kanaalweg" }),
  c("paraphrase", "de>en", "Wie exportiert ein Grower seine Erntedaten?", [T.dashboard], {
    answer: "export",
  }),
  c("paraphrase", "de>en", "Stockt die Firma das Elterngeld auf?", [T.benefits], { answer: "16 weeks" }),
  c("paraphrase", "de>en", "Wer sind unsere Wettbewerber?", [T.competitors]),
  c("paraphrase", "de>en", "Was ist beim Ausfall des Telemetrie-Brokers passiert?", [T.postmortem]),
  c("paraphrase", "de>en", "Ein Kunde sagt, Roboter beschädigen die Pflanzen. Was antworte ich?", [
    T.objections,
  ]),
  c("paraphrase", "de>en", "Brauche ich bei Krankheit ein Attest?", [T.timeOff], { answer: "doctor's note" }),
  c("paraphrase", "de>en", "Wie schnell müssen wir auf ein dringendes Ticket antworten?", [T.sla], {
    answer: "15 minutes",
  }),
  c("paraphrase", "de>en", "Auf welchen Messen sind wir nächstes Jahr?", [T.events]),
  c("paraphrase", "de>en", "Wie erkennt der Roboter reife Tomaten?", [T.perception]),
  c("paraphrase", "de>en", "Wie funktioniert die Altersvorsorge bei Fernhill?", [T.benefits], {
    answer: "6%",
  }),
  c("paraphrase", "de>en", "Worauf achte ich beim Review von Code?", [T.codeReview]),
  c("paraphrase", "en>de", "How do I reset my password?", [T.password]),
  c("paraphrase", "en>de", "My account is locked after too many attempts", [T.password], {
    answer: "30 Minuten",
  }),
  c("paraphrase", "en>de", "What is the daily meal allowance on business trips in Germany?", [T.travel], {
    answer: "28 Euro",
  }),
  c("paraphrase", "en>de", "Am I allowed to fly to a customer?", [T.travel], { answer: "sechs Stunden" }),
  c("paraphrase", "en>de", "The camera on the robot is dirty or fogged up", [T.errors], { answer: "V201" }),
  c("paraphrase", "en>de", "How do we send a broken battery back for replacement?", [T.rma]),
  c("paraphrase", "en>de", "How long does shipping a spare part to Spain take?", [T.rma], {
    answer: "2–3 Werktage",
  }),
  c("paraphrase", "en>de", "A customer wants us to delete their personal data", [T.gdpr]),
  c("paraphrase", "en>de", "Do I have to track my working hours?", [T.hours]),
  c("paraphrase", "en>de", "Is there extra pay for night work during harvest?", [T.hours], {
    answer: "25 %",
  }),
  c("paraphrase", "en>de", "How do I create an offer for a customer?", [T.quote]),
  c("paraphrase", "en>de", "How long is a quote valid?", [T.quote], { answer: "30 Tage" }),
  c("paraphrase", "en>de", "Who is our contact at the Hofmann nursery?", [T.hofmann], { answer: "Hofmann" }),
  c("paraphrase", "en>de", "How many robots does the Hofmann nursery rent?", [T.hofmann], { answer: "12" }),
  c("paraphrase", "en>de", "Do we have core working hours?", [T.hours], { answer: "Kernzeit" }),
  c("paraphrase", "en>de", "Can I travel first class by train?", [T.travel], { answer: "erste Klasse" }),
  c("paraphrase", "en>de", "The robot battery is overheating", [T.errors, T.battery]),
  c("paraphrase", "en>de", "I lost the phone with my authenticator app", [T.password]),
  c("paraphrase", "en>de", "What must support never do when the safety controller fails its self-test?", [
    T.errors,
  ]),
  c("paraphrase", "de>de", "Wie hoch ist die Verpflegungspauschale?", [T.travel], { answer: "28 Euro" }),
  c("paraphrase", "de>de", "Wie werden Überstunden ausgeglichen?", [T.hours], { answer: "drei Monaten" }),
  c("paraphrase", "de>de", "Ersatzteil für einen kaputten Greifer bestellen", [T.rma]),
  c("paraphrase", "de>de", "Ein Kunde will wissen, welche Daten wir über ihn speichern", [T.gdpr]),
  c("paraphrase", "de>de", "Wie viel Nachlass darf ich ohne Freigabe geben?", [T.quote, T.pricing]),
  c("paraphrase", "de>de", "Ich komme nicht mehr in mein Konto", [T.password]),
  c("paraphrase", "de>de", "Was zahlt die Firma, wenn ich mit dem eigenen Auto fahre?", [T.travel], {
    answer: "0,30",
  }),
  c("paraphrase", "de>de", "Die Klinge schneidet nicht mehr richtig", [T.errors], { answer: "M317" }),

  // Exact terms ---------------------------------------------------------------
  c("exact", "de>de", "Was bedeutet Fehler V214?", [T.errors], { answer: "V214" }),
  c("exact", "en>de", "What does error code M317 mean?", [T.errors], { answer: "M317" }),
  c("exact", "en>de", "S422", [T.errors], { answer: "S422" }),
  c("exact", "en>de", "error N508", [T.errors], { answer: "N508" }),
  c("exact", "en>en", "BrokerDiskHigh", [T.monitoring, T.postmortem]),
  c("exact", "en>en", "FleetAgentOffline alert", [T.monitoring], { answer: "FleetAgentOffline" }),
  c("exact", "en>en", "fern/+/debug/frames", [T.postmortem]),
  c("exact", "en>en", "make doctor", [T.setup], { answer: "make doctor" }),
  c("exact", "en>en", "fern-safety", [T.codeReview]),
  c("exact", "en>en", "thiserror or anyhow?", [T.rust], { answer: "thiserror" }),
  c("exact", "en>en", "spawn_blocking", [T.rust]),
  c("exact", "en>en", "wg-quick up", [T.vpn]),
  c("exact", "en>en", "fernhill-tcp profile", [T.vpn], { answer: "fernhill-tcp" }),
  c("exact", "en>en", "What is HIL?", [T.glossary], { answer: "Hardware-in-the-loop" }),
  c("exact", "de>en", "Was bedeutet KTLO?", [T.glossary], { answer: "KTLO" }),
  c("exact", "en>en", "BMS", [T.glossary, T.battery]),
  c("exact", "en>en", "OTA updates", [T.release, T.glossary]),
  c("exact", "en>de", "RMA", [T.rma, T.glossary]),
  c("exact", "en>en", "PickWise", [T.competitors]),
  c("exact", "en>en", "Agrobot Harvest X", [T.competitors]),
  c("exact", "en>en", "Fruit Logistica", [T.events]),
  c("exact", "en>en", "GreenTech Amsterdam", [T.events]),
  c("exact", "en>en", "Kanaalweg 18", [T.office]),
  c("exact", "en>en", "ADR 012", [T.adr]),
  c("exact", "en>en", "MQTT", [T.adr, T.postmortem]),
  c("exact", "en>de", "privacy@fernhill.example", [T.gdpr]),
  c("exact", "en>en", "P2 first reply time", [T.sla], { answer: "2 working hours" }),
  c("exact", "de>de", "Straelen", [T.hofmann]),
  c("exact", "en>en", "Basil meeting room", [T.office], { answer: "Basil" }),
  c("exact", "en>en", "make alert-test", [T.monitoring]),
  c("exact", "en>en", "rust-toolchain.toml", [T.rust]),
  c("exact", "en>en", "Resume row", [T.stalled, T.dashboard]),
  c("exact", "en>en", "SafetyStopSpike", [T.monitoring]),
  c("exact", "de>de", "Fehlercode E104", [T.errors, T.battery], { answer: "E104" }),

  // Typos ---------------------------------------------------------------------
  c("typo", "en>en", "trubleshooting stalled", [T.stalled]),
  c("typo", "en>en", "vacaton days", [T.timeOff]),
  c("typo", "en>en", "lerning budget", [T.learning]),
  c("typo", "en>de", "pasword reset", [T.password]),
  c("typo", "en>en", "compettitor overview", [T.competitors]),
  c("typo", "en>en", "relase process", [T.release]),
  c("typo", "de>de", "Reisekostn", [T.travel]),
  c("typo", "en>en", "onbaording checklist", [T.custOnboarding, T.firstWeek]),
  c("typo", "en>en", "perceptoin stack", [T.perception]),
  c("typo", "en>en", "VPN setpu mac", [T.vpn]),
  c("typo", "de>de", "Überstunen", [T.hours]),
  c("typo", "en>en", "secuirty incident", [T.incident]),
  c("typo", "en>en", "batery charging", [T.battery]),
  c("typo", "en>en", "postmortem broker outtage", [T.postmortem]),

  // Short keyword queries -----------------------------------------------------
  c("keyword", "en>en", "pension", [T.benefits]),
  c("keyword", "en>en", "parental leave", [T.benefits]),
  c("keyword", "en>en", "sick leave", [T.timeOff]),
  c("keyword", "en>en", "standup", [T.howWeWork]),
  c("keyword", "en>en", "squads", [T.howWeWork]),
  c("keyword", "en>en", "discounts", [T.pricing, T.quote]),
  c("keyword", "en>en", "referral bonus", [T.hiring]),
  c("keyword", "en>en", "salary bands", [T.reviews]),
  c("keyword", "en>en", "ripeness threshold", [T.dashboard, T.perception]),
  c("keyword", "en>en", "row report", [T.dashboard, T.glossary]),
  c("keyword", "en>en", "on-call handover", [T.oncall]),
  c("keyword", "de>de", "Spesen", [T.travel, T.expenses]),
  c("keyword", "de>de", "Datenschutz", [T.gdpr]),
  c("keyword", "de>de", "Kernzeit", [T.hours]),
  c("keyword", "de>en", "Elternzeit", [T.benefits]),
  c("keyword", "en>en", "hardware security key", [T.access]),
  c("keyword", "en>en", "retained messages", [T.postmortem]),
  c("keyword", "en>en", "company card", [T.expenses]),
  c("keyword", "de>de", "Lieferzeiten Ersatzteile", [T.rma]),

  // Long questions ------------------------------------------------------------
  c(
    "long",
    "en>en",
    "I'm a new support engineer and a grower just called saying their robot's light is red and it won't continue picking. What should I tell them to do, and when do I involve engineering?",
    [T.stalled, T.escalation],
  ),
  c(
    "long",
    "en>en",
    "We are preparing a proposal for a greenhouse with about twenty robots: which package applies, what does it cost per robot per month, and how much discount can I give without asking anyone?",
    [T.pricing],
    { answer: "1,950" },
  ),
  c(
    "long",
    "en>de",
    "I'm visiting a customer in Munich next month for three days. What hotel price is allowed and how do I get reimbursed for meals?",
    [T.travel],
  ),
  c(
    "long",
    "en>en",
    "Last night several robots at one site reported safety stops repeatedly within an hour. Which alert fires for that and who should be called first?",
    [T.monitoring],
    { answer: "SafetyStopSpike" },
  ),
  c(
    "long",
    "en>en",
    "My manager wants me to go to a computer vision conference in March. Does the company pay for it, and do those days count as holiday?",
    [T.learning],
  ),
  c(
    "long",
    "en>en",
    "A grower told me their export of last season's harvest data never showed up as a download. Is that expected, and how do exports of longer periods work?",
    [T.dashboard],
    { answer: "emailed" },
  ),
  c(
    "long",
    "en>en",
    "Can you summarise what went wrong in the October broker incident and which follow-up actions came out of it?",
    [T.postmortem],
  ),
  c(
    "long",
    "en>en",
    "I want to work from Portugal for two weeks this summer while visiting family. Is that allowed under our remote work rules?",
    [T.remote],
    { answer: "four weeks" },
  ),
  c(
    "long",
    "de>de",
    "Ein Grower aus Deutschland meldet, dass die Hyperspektralkamera nicht antwortet. Was soll ich tun und wie schnell kommt ein Ersatzteil?",
    [T.errors, T.rma],
  ),
  c(
    "long",
    "de>de",
    "Ich war als Techniker die ganze Nacht beim Kunden in der Ernte. Wann darf ich morgen wieder anfangen und bekomme ich einen Zuschlag?",
    [T.hours],
    { answer: "elf Stunden" },
  ),
  c(
    "long",
    "de>en",
    "Ich fange nächste Woche im Support an. Was passiert in meiner ersten Woche und mit wem esse ich am ersten Tag zu Mittag?",
    [T.firstWeek],
    { answer: "buddy" },
  ),
  c(
    "long",
    "en>en",
    "Before I merge my change to the safety controller, how many approvals do I need and from whom?",
    [T.codeReview],
    { answer: "two approvals" },
  ),

  // Answers in the middle of long pages ---------------------------------------
  c("deep", "en>en", "When is the row report published each morning?", [T.dashboard], { answer: "06:00" }),
  c("deep", "en>en", "What roles can dashboard users have?", [T.dashboard], { answer: "operator" }),
  c("deep", "en>en", "How should growers change the ripeness threshold?", [T.dashboard], { answer: "0.05" }),
  c("deep", "en>en", "What was the root cause of the broker outage?", [T.postmortem], {
    answer: "retained messages",
  }),
  c("deep", "en>en", "Why did the disk alert not page anyone in October?", [T.postmortem], {
    answer: "muted",
  }),
  c("deep", "en>en", "When were all robots picking again after the broker outage?", [T.postmortem], {
    answer: "04:50",
  }),
  c("deep", "en>en", "How should robots be stored over the winter?", [T.battery], { answer: "50% charge" }),
  c("deep", "en>en", "At what battery level does a robot drive to the dock?", [T.battery], { answer: "25%" }),
  c("deep", "en>en", "Which alert fires when undelivered messages pile up?", [T.monitoring], {
    answer: "BrokerQueueDepthHigh",
  }),
  c("deep", "en>de", "Which vision error means the ripeness assessment is uncertain?", [T.errors], {
    answer: "V230",
  }),
  c("deep", "en>de", "How much does a replacement cutting blade cost?", [T.errors], { answer: "12 Euro" }),
  c("deep", "en>de", "What is the hotel limit per night in Amsterdam?", [T.travel], { answer: "190 Euro" }),
  c("deep", "en>en", "The VPN says the handshake did not complete", [T.vpn], { answer: "expired" }),
  c("deep", "en>en", "The VPN is very slow in my hotel, what can I do?", [T.vpn], { answer: "fernhill-tcp" }),
  c("deep", "en>de", "Who do I talk to at Gärtnerei Hofmann about ripeness thresholds?", [T.hofmann], {
    answer: "Sabine Krüger",
  }),
  c("deep", "en>en", "What is the work sample for engineering candidates?", [T.hiring], {
    answer: "simulator",
  }),
  c("deep", "en>en", "Which alerts send a text to growers by default?", [T.dashboard], {
    answer: "red safety stops",
  }),
  c("deep", "de>de", "Was macht der Support bei einem gedrückten Not-Aus?", [T.errors], { answer: "S410" }),

  // Private notes and memory (Mara) -------------------------------------------
  c("private", "en>en", "What did I decide about the release cadence?", [T.memCadence]),
  c("private", "en>en", "How does Mara like her answers formatted?", [T.memAnswers]),
  c("private", "en>en", "Where does the orchard tier price change stand?", [T.memPricing]),
  c("private", "en>en", "What did Jonas bring up in our last one-on-one?", [T.oneOnOneJonas]),
  c("private", "en>en", "board meeting to-dos", [T.boardPrep]),
  c("private", "en>en", "What goes into the quarterly board report?", [T.memBoard]),
  c("private", "de>en", "Wie reist Mara am liebsten?", [T.memTravel]),
  c("private", "en>en", "Does Mara eat meat?", [T.memTravel], { answer: "Vegetarian" }),
  c("private", "de>de", "Was hat Klaus Hofmann am Telefon gesagt?", [T.hofmannCall]),
  c("private", "en>en", "opening an office in Spain", [T.memValencia, T.ideas]),
  c("private", "en>en", "support backlog numbers from Ines", [T.oneOnOneInes, T.boardPrep]),
  c("private", "en>en", "What is Mara responsible for?", [T.memRole]),
  c("private", "en>en", "hiring plan for perception", [T.boardPrep], { scope: "private" }),
  c("private", "en>en", "release trains", [T.memCadence], { scope: "memory" }),
  c("private", "en>en", "price increase for the orchard tier", [T.memPricing], { scope: "private" }),
  c("private", "de>en", "Was steht für die Board-Sitzung noch aus?", [T.boardPrep], { scope: "private" }),
  c("private", "en>de", "What did the Hofmann owner want for the expansion?", [T.hofmannCall], {
    scope: "private",
  }),
  c("private", "en>en", "ideas that are not ready to share", [T.ideas], { scope: "private" }),

  // Not answered by the wiki --------------------------------------------------
  c("none", "en>en", "What is the guest wifi password?", []),
  c("none", "en>en", "How do I book a company car?", []),
  c("none", "en>en", "What is our employee stock option plan?", []),
  c("none", "en>en", "What is the dress code for customer visits?", []),
  c("none", "en>en", "How do I file a bug in Jira?", []),
  c("none", "en>en", "What are the plans for the Christmas party?", []),
  c("none", "de>de", "Wie kündige ich meinen Arbeitsvertrag?", []),
  c("none", "de>de", "Welche Kündigungsfrist habe ich?", []),
  c("none", "en>en", "What is the Kubernetes cluster upgrade procedure?", []),
  c("none", "en>en", "Do we have a mobile app for growers?", []),
  c("none", "de>de", "Wie hoch ist die Miete für das Büro in Lund?", []),
  c("none", "en>en", "How do I order business cards?", []),
  c("none", "en>en", "What do I do when the fire alarm goes off in the office?", []),
  c("none", "de>de", "Welche Krankenkasse hat die Firma?", []),
  c("none", "en>en", "Which Python version do we use?", []),
  c("none", "en>en", "Can I bring my dog to the office?", []),
  c("none", "en>en", "What is the revenue target for 2027?", []),
  c("none", "en>en", "Who won the football match yesterday?", []),
  c("none", "en>en", "How do I configure SAML single sign-on for the grower dashboard?", []),
  c("none", "de>de", "Wo finde ich die Vorlage für Rechnungen?", []),
  c("none", "en>en", "How do I set up the VPN on my Mac?", [], { as: "theo" }),
  c("none", "en>en", "What should I do with a suspicious email asking for gift cards?", [], { as: "theo" }),
  c("none", "de>de", "Passwort zurücksetzen", [], { as: "theo" }),
  c("none", "en>en", "What's the status of the orchard tier pricing change?", [], { as: "theo" }),

  // Colloquial. The first nine were reported by hand against the demo and were tuned against: dev only.
  c("colloquial", "de>en", "Roboter bleibt stehen, was tun?", [T.stalled], { split: "dev" }),
  c("colloquial", "de>en", "Was mache ich, wenn ein Roboter stehen bleibt?", [T.stalled], { split: "dev" }),
  c("colloquial", "en>en", "robot stopped what to do", [T.stalled], { split: "dev" }),
  c("colloquial", "de>en", "Wer hat Bereitschaft diese Woche?", [T.oncall], { split: "dev" }),
  c("colloquial", "de>en", "Wie richte ich das VPN ein?", [T.vpn], { split: "dev" }),
  c("colloquial", "en>de", "E122", [T.errors], { answer: "E122", split: "dev" }),
  c("colloquial", "de>en", "Wie viele Urlaubstage habe ich?", [T.timeOff], {
    answer: "28 days",
    split: "dev",
  }),
  c("colloquial", "de>en", "Was hat Jonas im 1:1 gesagt?", [T.oneOnOneJonas], { split: "dev" }),
  c("colloquial", "en>en", "parking permit for visitors", [], { split: "dev" }),
  c("colloquial", "en>en", "robot won't move anymore", [T.stalled]),
  c("colloquial", "de>en", "Roboter fährt nicht mehr", [T.stalled]),
  c("colloquial", "en>en", "robot stuck in the greenhouse", [T.stalled]),
  c("colloquial", "en>en", "robot doesn't charge", [T.battery]),
  c("colloquial", "de>en", "Akku vom Roboter lädt nicht", [T.battery]),
  c("colloquial", "en>en", "who is on call", [T.oncall]),
  c("colloquial", "de>en", "wer ist gerade on call?", [T.oncall]),
  c("colloquial", "en>en", "how many vacation days do I get", [T.timeOff]),
  c("colloquial", "de>en", "wie nehm ich frei?", [T.timeOff]),
  c("colloquial", "en>en", "lost my laptop", [T.laptop]),
  c("colloquial", "de>en", "Laptop geklaut, was nun?", [T.laptop]),
  c("colloquial", "en>de", "forgot my password", [T.password]),
  c("colloquial", "de>de", "komm nicht mehr in mein Konto", [T.password]),
  c("colloquial", "en>en", "vpn not working", [T.vpn]),
  c("colloquial", "en>en", "how do we ship a new version", [T.release]),
  c("colloquial", "de>en", "Wie läuft ein Release ab?", [T.release]),
  c("colloquial", "de>en", "Was kostet ein Roboter?", [T.pricing]),
  c("colloquial", "en>en", "how much do customers pay", [T.pricing]),
  c("colloquial", "en>en", "customer says it's too expensive", [T.objections]),
  c("colloquial", "de>en", "Kunde sagt, zu teuer", [T.objections]),
  c("colloquial", "en>en", "first day, what do I need to know", [T.firstWeek, T.welcome]),
  c("colloquial", "de>en", "Erster Arbeitstag, was muss ich wissen?", [T.firstWeek, T.welcome]),
  c("colloquial", "en>de", "get money back for a train ticket", [T.travel, T.expenses]),
  c("colloquial", "de>de", "Spesen abrechnen", [T.travel, T.expenses]),
  c("colloquial", "en>en", "can I work from home", [T.remote]),
  c("colloquial", "de>en", "Homeoffice erlaubt?", [T.remote]),
  c("colloquial", "en>de", "do I get paid for overtime", [T.hours]),
  c("colloquial", "de>de", "Überstunden, was gilt?", [T.hours]),
  c("colloquial", "en>de", "customer robot broken, needs a new part", [T.rma]),
  c("colloquial", "en>de", "robot shows an error code", [T.errors]),
  c("colloquial", "de>de", "Roboter zeigt einen Fehler an", [T.errors]),
  c("colloquial", "en>en", "support ticket needs an engineer", [T.escalation]),
  c("colloquial", "de>en", "Ticket an die Entwickler weitergeben", [T.escalation]),
  c("colloquial", "en>en", "how fast do we have to answer customers", [T.sla]),
  c("colloquial", "de>en", "komische Mail bekommen", [T.phishing]),
  c("colloquial", "en>en", "need a new software licence", [T.software]),
  c("colloquial", "de>en", "Entwicklungsumgebung einrichten", [T.setup]),
  c("colloquial", "en>en", "new customer, what do we do first", [T.custOnboarding]),
  c("colloquial", "de>en", "Wir wurden gehackt, was jetzt?", [T.incident]),
  c("colloquial", "de>en", "Zahlt die Firma Weiterbildung?", [T.learning]),
  c("colloquial", "de>en", "Was war beim Ausfall im Oktober?", [T.postmortem]),
  c("colloquial", "de>en", "Kunde sieht keine Daten im Dashboard", [T.dashboard]),
  c("colloquial", "en>en", "who are we up against", [T.competitors]),
  c("colloquial", "de>en", "Wann ist das Mitarbeitergespräch?", [T.reviews]),
  c("colloquial", "en>de", "customer wants their data deleted", [T.gdpr]),
  c("colloquial", "de>de", "Kantine, was gibt es heute?", []),
  c("colloquial", "en>en", "bike leasing", [T.benefits]),
  c("colloquial", "en>en", "team ski trip", []),
  c("colloquial", "de>de", "Betriebsrat Kontakt", []),
];

/** Deterministic held-out split: about one case in three, by a hash of the query. */
export function splitOf(evalCase: EvalCase): "dev" | "test" {
  if (evalCase.split) return evalCase.split;
  const byte = createHash("sha256").update(evalCase.query).digest()[0] ?? 0;
  return byte % 3 === 0 ? "test" : "dev";
}
