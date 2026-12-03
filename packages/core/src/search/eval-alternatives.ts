/**
 * Alternatives an AI caller would send with `search` for the cross-language, colloquial and unanswerable eval
 * cases (`eval.ts --alternatives`). Written mechanically from the question alone: a faithful translation into
 * the other language, then one rephrasing with common synonyms in the question's language. No page titles and
 * no words taken from the pages; the author had read the demo pages before, so treat the gain as optimistic.
 */
export const ALTERNATIVES: Record<string, [string, string]> = {
  // Cross-language
  "Wie beantrage ich Urlaub?": ["How do I request vacation?", "Urlaubsantrag stellen, freie Tage beantragen"],
  "Was tun, wenn mein Laptop gestohlen wurde?": [
    "What to do if my laptop was stolen?",
    "Notebook gestohlen, Diebstahl melden",
  ],
  "Wie richte ich meinen Rechner für die Entwicklung ein?": [
    "How do I set up my computer for development?",
    "Entwicklerrechner einrichten, Installation",
  ],
  "Wie viel Geld bekomme ich für Weiterbildung?": [
    "How much money do I get for further training?",
    "Weiterbildungsbudget, Fortbildung Kosten",
  ],
  "Wann gebe ich ein Problem an die Entwickler weiter?": [
    "When do I pass a problem on to the developers?",
    "Problem an Entwicklung eskalieren, weiterleiten",
  ],
  "Darf ich von zu Hause arbeiten?": [
    "Am I allowed to work from home?",
    "Homeoffice, mobiles Arbeiten Regeln",
  ],
  "Wer hat nachts Bereitschaft?": ["Who is on call at night?", "Rufbereitschaft nachts, Nachtdienst"],
  "Was kostet ein Roboter im Monat?": ["How much does a robot cost per month?", "Roboter Monatspreis, Miete"],
  "Wie komme ich von unterwegs ins Firmennetz?": [
    "How do I access the company network remotely?",
    "Fernzugriff Firmennetzwerk, VPN",
  ],
  "Was mache ich mit einer verdächtigen E-Mail?": [
    "What do I do with a suspicious email?",
    "verdächtige Mail melden, Betrugsversuch",
  ],
  "Wie lange hält der Akku eines Roboters?": [
    "How long does a robot's battery last?",
    "Akkulaufzeit Roboter, Batterie Laufzeit",
  ],
  "Wie läuft ein Bewerbungsprozess bei uns ab?": [
    "How does our application process work?",
    "Bewerbung Ablauf, Einstellungsprozess, Vorstellungsgespräch",
  ],
  "Wann gibt es Gehaltserhöhungen?": [
    "When are there salary raises?",
    "Gehaltserhöhung Zeitpunkt, Lohnanpassung",
  ],
  "Wie kommt neue Software auf die Roboter?": [
    "How does new software get onto the robots?",
    "Software-Update Roboter ausrollen, aufspielen",
  ],
  "Wo genau ist unser Büro in Utrecht?": ["Where exactly is our office in Utrecht?", "Büro Utrecht Adresse"],
  "Wie exportiert ein Grower seine Erntedaten?": [
    "How does a grower export their harvest data?",
    "Erntedaten exportieren, Datenexport Kunde",
  ],
  "Stockt die Firma das Elterngeld auf?": [
    "Does the company top up parental allowance?",
    "Elterngeld Zuschuss Arbeitgeber, Elternzeit Leistungen",
  ],
  "Wer sind unsere Wettbewerber?": ["Who are our competitors?", "Konkurrenz, Mitbewerber Überblick"],
  "Was ist beim Ausfall des Telemetrie-Brokers passiert?": [
    "What happened during the telemetry broker outage?",
    "Telemetrie-Broker Störung Ursache",
  ],
  "Ein Kunde sagt, Roboter beschädigen die Pflanzen. Was antworte ich?": [
    "A customer says robots damage the plants. What do I answer?",
    "Kundeneinwand Pflanzenschäden durch Roboter, Antwort",
  ],
  "Brauche ich bei Krankheit ein Attest?": [
    "Do I need a doctor's note when I am sick?",
    "Krankmeldung ärztliche Bescheinigung",
  ],
  "Wie schnell müssen wir auf ein dringendes Ticket antworten?": [
    "How fast do we have to respond to an urgent ticket?",
    "Reaktionszeit dringendes Ticket, Antwortzeit",
  ],
  "Auf welchen Messen sind wir nächstes Jahr?": [
    "Which trade fairs are we attending next year?",
    "Messetermine nächstes Jahr, Ausstellungen",
  ],
  "Wie erkennt der Roboter reife Tomaten?": [
    "How does the robot recognize ripe tomatoes?",
    "Reifeerkennung Tomaten Kamera",
  ],
  "Wie funktioniert die Altersvorsorge bei Fernhill?": [
    "How does the pension plan work at Fernhill?",
    "betriebliche Altersvorsorge, Rente Zuschuss",
  ],
  "Worauf achte ich beim Review von Code?": [
    "What do I pay attention to when reviewing code?",
    "Code-Review Regeln, Prüfung von Änderungen",
  ],
  "How do I reset my password?": ["Wie setze ich mein Passwort zurück?", "forgot password, change password"],
  "My account is locked after too many attempts": [
    "Mein Konto ist nach zu vielen Versuchen gesperrt",
    "account locked out, too many failed logins",
  ],
  "What is the daily meal allowance on business trips in Germany?": [
    "Wie hoch ist die Verpflegungspauschale auf Dienstreisen in Deutschland?",
    "per diem meals business travel Germany",
  ],
  "Am I allowed to fly to a customer?": [
    "Darf ich zu einem Kunden fliegen?",
    "flights for customer visits allowed",
  ],
  "The camera on the robot is dirty or fogged up": [
    "Die Kamera am Roboter ist verschmutzt oder beschlagen",
    "robot camera lens dirty, condensation",
  ],
  "How do we send a broken battery back for replacement?": [
    "Wie schicken wir einen defekten Akku zum Austausch zurück?",
    "return defective battery, replacement shipment",
  ],
  "How long does shipping a spare part to Spain take?": [
    "Wie lange dauert der Versand eines Ersatzteils nach Spanien?",
    "spare part delivery time Spain",
  ],
  "A customer wants us to delete their personal data": [
    "Ein Kunde möchte, dass wir seine personenbezogenen Daten löschen",
    "customer data deletion request, privacy",
  ],
  "Do I have to track my working hours?": [
    "Muss ich meine Arbeitszeit erfassen?",
    "time tracking working hours, record hours",
  ],
  "Is there extra pay for night work during harvest?": [
    "Gibt es einen Zuschlag für Nachtarbeit während der Ernte?",
    "night shift bonus harvest season",
  ],
  "How do I create an offer for a customer?": [
    "Wie erstelle ich ein Angebot für einen Kunden?",
    "write a quote for a customer, proposal",
  ],
  "How long is a quote valid?": ["Wie lange ist ein Angebot gültig?", "offer validity period"],
  "Who is our contact at the Hofmann nursery?": [
    "Wer ist unser Ansprechpartner bei der Gärtnerei Hofmann?",
    "Hofmann nursery contact person",
  ],
  "How many robots does the Hofmann nursery rent?": [
    "Wie viele Roboter mietet die Gärtnerei Hofmann?",
    "Hofmann nursery number of robots",
  ],
  "Do we have core working hours?": ["Haben wir Kernarbeitszeiten?", "core hours, required working times"],
  "Can I travel first class by train?": [
    "Darf ich mit der Bahn erster Klasse fahren?",
    "train first class allowed",
  ],
  "The robot battery is overheating": [
    "Der Akku des Roboters wird zu heiß",
    "robot battery too hot, overheating",
  ],
  "I lost the phone with my authenticator app": [
    "Ich habe das Handy mit meiner Authenticator-App verloren",
    "lost phone two-factor authentication app",
  ],
  "What must support never do when the safety controller fails its self-test?": [
    "Was darf der Support nie tun, wenn der Sicherheitscontroller seinen Selbsttest nicht besteht?",
    "safety controller self-test failure support rules",
  ],
  "What does error code M317 mean?": ["Was bedeutet Fehlercode M317?", "M317 error meaning"],
  S422: ["Fehlercode S422", "error code S422"],
  "error N508": ["Fehler N508", "N508 error code meaning"],
  "Was bedeutet KTLO?": ["What does KTLO mean?", "KTLO Abkürzung Bedeutung"],
  RMA: ["RMA Rücksendung", "return merchandise authorization"],
  "privacy@fernhill.example": ["privacy@fernhill.example Datenschutz", "privacy email address"],
  "pasword reset": ["Passwort zurücksetzen", "password reset, forgot password"],
  Elternzeit: ["parental leave", "Elternzeit Regelung, Elternurlaub"],
  "I'm visiting a customer in Munich next month for three days. What hotel price is allowed and how do I get reimbursed for meals?":
    [
      "Ich besuche nächsten Monat für drei Tage einen Kunden in München. Welcher Hotelpreis ist erlaubt und wie bekomme ich Mahlzeiten erstattet?",
      "hotel limit Munich, meal reimbursement business trip",
    ],
  "Ich fange nächste Woche im Support an. Was passiert in meiner ersten Woche und mit wem esse ich am ersten Tag zu Mittag?":
    [
      "I start in support next week. What happens in my first week and who do I have lunch with on the first day?",
      "erste Woche Support Einarbeitung, Mittagessen erster Tag",
    ],
  "Which vision error means the ripeness assessment is uncertain?": [
    "Welcher Vision-Fehler bedeutet, dass die Reifebewertung unsicher ist?",
    "camera error ripeness uncertain",
  ],
  "How much does a replacement cutting blade cost?": [
    "Wie viel kostet eine Ersatz-Schneidklinge?",
    "spare cutting blade price",
  ],
  "What is the hotel limit per night in Amsterdam?": [
    "Wie hoch ist das Hotellimit pro Nacht in Amsterdam?",
    "Amsterdam hotel maximum price per night",
  ],
  "Who do I talk to at Gärtnerei Hofmann about ripeness thresholds?": [
    "Mit wem spreche ich bei der Gärtnerei Hofmann über Reifegrad-Schwellen?",
    "Hofmann contact ripeness thresholds",
  ],
  "Wie reist Mara am liebsten?": ["How does Mara prefer to travel?", "Mara Reisevorlieben"],
  "Was steht für die Board-Sitzung noch aus?": [
    "What is still open for the board meeting?",
    "Board-Sitzung offene Punkte, Vorbereitung",
  ],
  "What did the Hofmann owner want for the expansion?": [
    "Was wollte der Inhaber von Hofmann für die Erweiterung?",
    "Hofmann owner expansion wishes",
  ],
  // Not covered by the wiki
  "What is the guest wifi password?": ["Wie lautet das WLAN-Passwort für Gäste?", "guest wifi login"],
  "How do I book a company car?": ["Wie buche ich einen Firmenwagen?", "reserve company vehicle, pool car"],
  "What is our employee stock option plan?": [
    "Was ist unser Mitarbeiter-Aktienoptionsprogramm?",
    "ESOP employee equity shares",
  ],
  "What is the dress code for customer visits?": [
    "Was ist die Kleiderordnung bei Kundenbesuchen?",
    "what to wear at customer meetings",
  ],
  "How do I file a bug in Jira?": ["Wie lege ich einen Bug in Jira an?", "create Jira issue, report bug"],
  "What are the plans for the Christmas party?": [
    "Was ist für die Weihnachtsfeier geplant?",
    "holiday party plans, year-end event",
  ],
  "Wie kündige ich meinen Arbeitsvertrag?": [
    "How do I terminate my employment contract?",
    "Kündigung Arbeitsvertrag, selbst kündigen",
  ],
  "Welche Kündigungsfrist habe ich?": ["What notice period do I have?", "Kündigungsfrist Arbeitnehmer"],
  "What is the Kubernetes cluster upgrade procedure?": [
    "Wie läuft das Upgrade des Kubernetes-Clusters ab?",
    "upgrade k8s cluster steps",
  ],
  "Do we have a mobile app for growers?": [
    "Haben wir eine mobile App für Grower?",
    "smartphone app for customers",
  ],
  "Wie hoch ist die Miete für das Büro in Lund?": [
    "How high is the rent for the office in Lund?",
    "Büromiete Lund Kosten",
  ],
  "How do I order business cards?": ["Wie bestelle ich Visitenkarten?", "order visiting cards"],
  "What do I do when the fire alarm goes off in the office?": [
    "Was mache ich, wenn im Büro der Feueralarm losgeht?",
    "fire alarm evacuation office",
  ],
  "Welche Krankenkasse hat die Firma?": [
    "Which health insurance does the company have?",
    "Krankenversicherung Firma, Krankenkasse Arbeitgeber",
  ],
  "Which Python version do we use?": ["Welche Python-Version verwenden wir?", "Python version standard"],
  "Can I bring my dog to the office?": [
    "Darf ich meinen Hund mit ins Büro bringen?",
    "dogs allowed in office, pets",
  ],
  "What is the revenue target for 2027?": [
    "Was ist das Umsatzziel für 2027?",
    "2027 sales goal revenue plan",
  ],
  "Who won the football match yesterday?": [
    "Wer hat gestern das Fußballspiel gewonnen?",
    "football result yesterday",
  ],
  "How do I configure SAML single sign-on for the grower dashboard?": [
    "Wie konfiguriere ich SAML Single Sign-on für das Grower-Dashboard?",
    "SSO setup SAML dashboard login",
  ],
  "Wo finde ich die Vorlage für Rechnungen?": [
    "Where do I find the invoice template?",
    "Rechnungsvorlage, Muster Rechnung",
  ],
  // Colloquial
  "How do I set up the VPN on my Mac?": ["Wie richte ich das VPN auf meinem Mac ein?", "VPN macOS setup"],
  "What should I do with a suspicious email asking for gift cards?": [
    "Was soll ich mit einer verdächtigen E-Mail tun, die nach Geschenkkarten fragt?",
    "gift card scam email, report suspicious mail",
  ],
  "Passwort zurücksetzen": ["reset password", "Passwort vergessen, neues Passwort"],
  "What's the status of the orchard tier pricing change?": [
    "Wie ist der Stand der Preisänderung für den Orchard-Tarif?",
    "orchard tier price change status",
  ],
  "Roboter bleibt stehen, was tun?": ["Robot stops, what to do?", "Roboter stoppt, hält an, Störung beheben"],
  "Was mache ich, wenn ein Roboter stehen bleibt?": [
    "What do I do when a robot stops?",
    "Roboter hält an, Stillstand beheben",
  ],
  "robot stopped what to do": [
    "Roboter ist stehen geblieben, was tun?",
    "robot halted, not moving, how to fix",
  ],
  "Wer hat Bereitschaft diese Woche?": [
    "Who is on call this week?",
    "Rufbereitschaft diese Woche, Dienstplan",
  ],
  "Wie richte ich das VPN ein?": ["How do I set up the VPN?", "VPN einrichten, Installation VPN-Zugang"],
  E122: ["Fehler E122", "error code E122"],
  "Wie viele Urlaubstage habe ich?": ["How many vacation days do I have?", "Urlaubsanspruch Tage pro Jahr"],
  "Was hat Jonas im 1:1 gesagt?": ["What did Jonas say in the 1:1?", "Jonas Einzelgespräch Notizen"],
  "parking permit for visitors": ["Parkausweis für Besucher", "visitor parking pass"],
  "robot won't move anymore": ["Roboter bewegt sich nicht mehr", "robot not moving, stuck"],
  "Roboter fährt nicht mehr": ["robot doesn't drive anymore", "Roboter bewegt sich nicht, steht still"],
  "robot stuck in the greenhouse": [
    "Roboter steckt im Gewächshaus fest",
    "robot blocked greenhouse cannot move",
  ],
  "robot doesn't charge": ["Roboter lädt nicht", "robot battery not charging, charger"],
  "Akku vom Roboter lädt nicht": [
    "Robot battery is not charging",
    "Roboter Batterie Ladeproblem, Ladestation",
  ],
  "who is on call": ["wer hat Bereitschaft", "on-call schedule, who is on duty"],
  "wer ist gerade on call?": ["who is on call right now?", "aktuelle Rufbereitschaft, Bereitschaftsdienst"],
  "how many vacation days do I get": ["wie viele Urlaubstage bekomme ich", "annual leave days entitlement"],
  "wie nehm ich frei?": ["how do I take time off?", "Urlaub nehmen, freinehmen beantragen"],
  "lost my laptop": ["Laptop verloren", "laptop missing, notebook lost"],
  "Laptop geklaut, was nun?": ["Laptop stolen, what now?", "Notebook gestohlen, Diebstahl melden"],
  "forgot my password": ["Passwort vergessen", "reset password, cannot log in"],
  "komm nicht mehr in mein Konto": [
    "can't get into my account anymore",
    "Konto gesperrt, Anmeldung geht nicht",
  ],
  "vpn not working": ["VPN funktioniert nicht", "VPN connection problem, cannot connect"],
  "how do we ship a new version": [
    "wie liefern wir eine neue Version aus",
    "deploy new software version, rollout",
  ],
  "Wie läuft ein Release ab?": ["How does a release work?", "Release Ablauf, neue Version ausrollen"],
  "Was kostet ein Roboter?": ["How much does a robot cost?", "Roboter Preis, Kosten"],
  "how much do customers pay": ["wie viel zahlen Kunden", "prices for customers, cost"],
  "customer says it's too expensive": ["Kunde sagt, es ist zu teuer", "customer price complaint, too costly"],
  "Kunde sagt, zu teuer": ["customer says too expensive", "Kunde Preis zu hoch, Einwand"],
  "first day, what do I need to know": [
    "erster Tag, was muss ich wissen",
    "new employee first day information",
  ],
  "Erster Arbeitstag, was muss ich wissen?": [
    "First day at work, what do I need to know?",
    "neuer Mitarbeiter, erster Tag Infos",
  ],
  "get money back for a train ticket": [
    "Geld für ein Zugticket zurückbekommen",
    "reimburse train ticket, expense claim",
  ],
  "Spesen abrechnen": ["submit expenses", "Auslagen erstatten, Reisekosten abrechnen"],
  "can I work from home": ["darf ich von zu Hause arbeiten", "working from home allowed, remote"],
  "Homeoffice erlaubt?": ["Is working from home allowed?", "von zu Hause arbeiten, mobiles Arbeiten"],
  "do I get paid for overtime": ["bekomme ich Überstunden bezahlt", "overtime compensation, extra hours"],
  "Überstunden, was gilt?": ["Overtime, what are the rules?", "Mehrarbeit Regelung, Überstunden Ausgleich"],
  "customer robot broken, needs a new part": [
    "Roboter beim Kunden kaputt, braucht ein neues Teil",
    "customer robot defective, spare part replacement",
  ],
  "robot shows an error code": ["Roboter zeigt einen Fehlercode an", "robot error message meaning"],
  "Roboter zeigt einen Fehler an": ["robot shows an error", "Roboter Fehlermeldung, Fehlercode Bedeutung"],
  "support ticket needs an engineer": [
    "Support-Ticket braucht einen Entwickler",
    "hand ticket to engineers, escalate",
  ],
  "Ticket an die Entwickler weitergeben": [
    "pass a ticket on to the developers",
    "Ticket eskalieren, an Entwicklung übergeben",
  ],
  "how fast do we have to answer customers": [
    "wie schnell müssen wir Kunden antworten",
    "customer response time, reply deadline",
  ],
  "komische Mail bekommen": ["got a strange email", "verdächtige E-Mail, seltsame Nachricht"],
  "need a new software licence": ["brauche eine neue Softwarelizenz", "buy software license, request tool"],
  "Entwicklungsumgebung einrichten": [
    "set up development environment",
    "Entwicklerrechner einrichten, Installation",
  ],
  "new customer, what do we do first": ["neuer Kunde, was machen wir zuerst", "new client first steps"],
  "Wir wurden gehackt, was jetzt?": [
    "We got hacked, what now?",
    "Hackerangriff, Sicherheitsvorfall, was tun",
  ],
  "Zahlt die Firma Weiterbildung?": [
    "Does the company pay for further training?",
    "Fortbildung Kostenübernahme, Weiterbildung Budget",
  ],
  "Was war beim Ausfall im Oktober?": [
    "What happened in the outage in October?",
    "Störung Oktober, Ausfall Ursache",
  ],
  "Kunde sieht keine Daten im Dashboard": [
    "Customer sees no data in the dashboard",
    "Dashboard leer beim Kunden, keine Daten angezeigt",
  ],
  "who are we up against": ["gegen wen treten wir an", "competitors, competition"],
  "Wann ist das Mitarbeitergespräch?": [
    "When is the employee appraisal meeting?",
    "Mitarbeitergespräch Termin, jährliches Gespräch",
  ],
  "customer wants their data deleted": [
    "Kunde möchte, dass seine Daten gelöscht werden",
    "customer data deletion request",
  ],
  "Kantine, was gibt es heute?": ["Canteen, what's on today?", "Mittagessen heute, Speiseplan"],
  "bike leasing": ["Fahrradleasing", "company bike, bicycle lease"],
  "team ski trip": ["Team-Skiausflug", "ski trip with colleagues, team event"],
  "Betriebsrat Kontakt": ["works council contact", "Ansprechpartner Betriebsrat"],
};
