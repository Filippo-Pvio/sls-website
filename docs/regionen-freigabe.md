# SLS Regionen RC 2.1 – bedingte technische Freigabe

Stand 23.12.2026 · Entscheidungsvorlage für die Geschäftsführung · Nur Vorschau

Die technische Empfehlung gilt für den regionalen Zusatz im Stand f9a248de6baf54581c3d0a9b19c8c557747915c3 gegen main 50dd0d08c77729a0067a8b6192b14b7dc5118ac6. Die nachfolgenden Prüfunterlagen liegen außerhalb der öffentlichen Ausgabe. Veröffentlichung, Aktivierung und Überwachung in Produktion erfordern einen gesonderten Auftrag. Keine Änderung an SIA, GTM, Pixel oder Einwilligungen vorgesehen.

## Nachweise und Grenzen

698 von 700 bestandenen Tests. 1.139 statische Dateien ohne Differenz. Die dynamischen Routen wurden separat geprüft. 55 zusätzliche isolierte Prüfungen bestanden mit dem Entwurf GTM-W3LWF7C6_SLS-Meta_V23_Tag85_2026-12-17.json. Dessen Skripte 85 und 95 stimmen mit den Vorlagen im Generator überein. Simulierte Dienste belegen weder den veröffentlichten GTM-Stand noch die Zählung bei Meta. Die 55 Prüfungen ersetzen keine der folgenden Ausnahmen.

## Zwei befristete Ausnahmen

1. **GTM-01 · qa/gtm-meta-guard.test.mjs**. Modulstart scheitert wegen fehlender Quelldatei gtm-v23-live.json. Ohne den ursprünglichen Container ist die unveränderte Übernahme aller Abhängigkeiten und die Zurückweisung geänderter Eingaben im historischen Durchlauf offen. Ersatznachweis für das Laufzeitverhalten umfasst Einwilligung, Widerruf, Ladefehler, URL-Schutz und doppelte Meldungen.
2. **GTM-02 · qa/meta-capi.test.mjs · GTM migrates the existing Meta tags**. Derselbe Ausgangsexport fehlt. Der vollständige Vorher-nachher-Nachweis für GA4, Trigger und Einwilligungsregeln bleibt offen. Der isolierte Test bestätigt die Event-ID am simulierten Pixel. Beim Vergleich der beiden Dezember-Entwürfe unterscheiden sich nur Tags 85 und 95, Trigger, Variablen und Einwilligungseinstellungen stimmen überein.

Beide Fehler waren auf main reproduzierbar. Die Dezember-Entwürfe werden als Migrationseingabe abgewiesen. Schutzprüfungen unverändert lassen. Technische Betreuung beschafft den authentischen Export vor der Migration aus dem Archiv und führt mit SLS_GTM_EXPORT auf diese Datei beide Tests erneut aus. Abschluss erst nach fehlerfreiem Lauf dokumentieren. Keine Quelldatei oder Schlüssel ins Repository einchecken.

Die Ausnahme gilt nur für diese regionale Übernahme, längstens bis zur Abschlussprüfung an Tag 7. Bei Änderungen an Tracking, Einwilligung, Formularen oder Migration erlischt sie sofort. Bei anderem Basisstand neu vergleichen. Weitere Fehler stoppen die Freigabe. Offene Punkte an Tag 7 erneut der Geschäftsführung vorlegen. Keine automatische Verlängerung.

## Vor einer Veröffentlichung

- Geschäftsführung bestätigt separat Livegang und beide Ausnahmen. Technik protokolliert Zielstand, aktuelle Produktionsversion, Rückfallversion, Konfigurationsstand ohne Geheimnisse und verantwortliche Person. Referenz am Prüftag war dpl_Gx94gLarBJrt4XVD6kDQrqR638Sv. Bei Änderungen neu prüfen.
- Tests und Ausgabevergleich wiederholen. Keine neuen Fehler akzeptieren. Aktuelle Antwortzeiten und Fehlerquoten der Bestandsseiten aus vorhandenen Logs als Vergleich festhalten.
- Erst nach Freigabe den privaten Speicher sls-regionen-produktiv-261223 in Frankfurt zuordnen. Belegung von BLOB_READ_WRITE_TOKEN vorher prüfen, keine fremde Zuordnung überschreiben. Vorschauzugang getrennt halten. SLS_REGIONS_RELEASE=1 ist für Build und Laufzeit erforderlich. Ohne Schalter bleiben regionale Routen potenziell direkt erreichbar. Für vollständigen Rückbau vorige Version wiederherstellen.
- Vor Umschaltung Speicherzuordnung und Zugriff prüfen. Keine Testorte in den produktiven Bestand schreiben. Bei unklarer Zuordnung stoppen.

## Erfolgskontrolle ab tatsächlicher Umschaltung T

Technik führt die Prüfungen manuell durch und berichtet der Geschäftsführung. Kein Zeitplan aktiviert. Alle Zeiten relativ zu T, Protokollzeit in Europe/Berlin.

| Zeitpunkt | Nachweis |
|---|---|
| T + 5 Minuten | Prüfroutine ausführen. Desktop und Mobilansicht von Startseite, Immobilien, Exposé, Impressum und Datenschutz vergleichen. Cookie-Banner, Ablehnen, Widerruf und Navigation prüfen. Keine Formulare absenden. |
| T + 30 Minuten | Erneuter Lauf. Regionale Sitemap, kanonische URLs, Filter mit noindex und Bestandslinks prüfen. Speicher anhand natürlicher Einträge und Logs prüfen. Auf regional_city_registry_unavailable achten. X-SLS-Registry existiert nur in der Vorschau. |
| T + 24 Stunden | Fehlerquote und Ladezeiten mit Ausgangswerten vergleichen. Öffentliche Angebote stichprobenartig abgleichen. Nur vorhandene Diagnosen zu Einwilligung und doppelten Leads prüfen. Fehlende Ereignisse als offen kennzeichnen. |
| T + 72 Stunden | Neue Orte, Wegfall und Wiederaufnahme prüfen, soweit real eingetreten. Ab drei Angeboten darf ein Ort in die Sitemap. Kategorien benötigen mindestens drei und weniger als alle Ortsangebote. Leere bekannte Orte bleiben erreichbar und ohne Indexfreigabe. |
| T + 7 Tage | Routine wiederholen, Verlauf, Speicher, Suchmaschinenabrufe und verfügbare Search-Console-Daten auswerten. Keine Indexierungs- oder ChatGPT-Platzierung garantieren. Ausnahmen schließen oder neu entscheiden. |

Offline-Selbsttest mit `node qa/regionen-kontrolle.mjs`. Nach separater Freigabe und erfolgter Umschaltung startet `SLS_MONITOR_APPROVED=1 node qa/regionen-kontrolle.mjs --nach-livegang` genau einen Lauf mit GET-Anfragen an sls.de. Keine Weiterleitungen, Skriptausführung im Browser oder Formularübermittlung. Regionale Aufrufe können reguläre Speicheraktualisierungen auslösen. Bei fehlender Kategorie den Bestand manuell prüfen.

## Entscheidung bei Abweichungen

Bei Datenschutzfehler, fremdem Speicher, nicht öffentlichen Angeboten oder Ausfall einer Kernfunktion sofort eskalieren und weitere Freigabeschritte stoppen. Bei HTTP-Fehler, falscher Indexierung oder Speicherwarnung nach fünf Minuten erneut prüfen. Bei Wiederholung Rückkehr zur dokumentierten Vorversion empfehlen. Bei mehr als 30 Prozent höherer p95-Ladezeit in zwei aufeinanderfolgenden 15-Minuten-Fenstern mit je mindestens 30 vergleichbaren Aufrufen Ursache prüfen. Geringe Datenmenge als offen werten. Diese Schwellen sind vorgeschlagene Betriebswerte.

Bei autorisiertem Rückbau vorherige Website-Version und ursprüngliche Variablenzuordnung wiederherstellen, Speicher erhalten, Bestandsseiten und Sitemap erneut kontrollieren. SIA und GTM unangetastet lassen.

Pro Termin protokollieren – Datum, Prüfer, Deployment, Messwerte, Ergebnis, anonymisierter Nachweis, Abweichung, Maßnahme, nächste Prüfung. Abschluss nur bei belegten Ergebnissen. Fehlende Beobachtungen ausdrücklich offen führen.
