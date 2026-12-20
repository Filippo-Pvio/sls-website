# SIA / Propstack – Stabilitätsprüfung (20.12.2026)

## Freigabegrenze
Entwicklungsbranch `fix/sia-propstack-stability` auf Basis `e5d472ee90122d8f694ab3d88782903c8ace3f8c` (Meta-Produktionsrelease). Kein Merge, keine Produktionsbereitstellung, keine Änderung an produktiven Umgebungsvariablen, GTM, Pixel oder CAPI. Tests ausschließlich mit synthetischen HTTP-/Redis-Fixtures; keine echten Formulare, Kunden, CRM-Schreibvorgänge oder Conversion-Ereignisse.

## Bestand und Evidenz
Ungefilterte Produktionslogs in 3-Stunden-Abschnitten (bei zuvor abgeschnittenen Tagesabfragen) vom 13.12., 08:45 Uhr bis 20.12., 08:45 Uhr MEZ: 915 Logzeilen, 348 `reference_broker_details_failed` (Timeout), 117 eindeutige Request-IDs. Keine Stichproben-Lücke durch das bekannte Limit von 100 pro Abfrage in den unterteilten Abschnitten. Keine Garantie für Vollständigkeit außerhalb der vom Anbieter zurückgegebenen Logs. Gefilterte Abfrage nach Warnung/Fehler unterschlug die Referenzwarnungen; nicht für die Zählung verwendet.

| 24h-Fenster bis 08:45 Uhr MEZ | Warnungen | Requests |
|---|---:|---:|
| 14.12. | 12 | 8 |
| 15.12. | 50 | 13 |
| 16.12. | 55 | 11 |
| 17.12. | 57 | 18 |
| 18.12. | 73 | 24 |
| 19.12. | 23 | 9 |
| 20.12. | 78 | 34 |
| Summe | 348 | 117 |

Dazu zwei `property_feed_failed` und ein `property_catalog_failed` (Timeout), keine SIA-Logzeilen im gelieferten Ausschnitt. Runtime-Fehlercluster bestätigen die drei übrigen Fehler. Die Warnungen stammen vom Referenz-Endpunkt, nicht von einem nachweislich fehlerhaften SIA-Aufruf. Die Provider-Grundursache (Last, Netzwerk, Rate-Limit, Funktionsregion, Providerwartung) bleibt ohne Provider-Telemetrie ungeklärt.

Separat: Vercel Observability, Produktionsfilter, 7-Tage-Abfrage nach Route. Die Ausgabe ist auf 100 Stundenwerte gekürzt; es handelt sich um Stichproben von stündlichen P95-Werten, nicht den P95 der gesamten Woche:
- Referenz-Endpunkt: 2,784–20,435 s (Median der sichtbaren Stunden-P95 12,162 s)
- Immobilien-Endpunkt: 3,325–5,983 s (Median 4,238 s)
- Detailseiten: 1,208–13,026 s (Median 1,564 s)
- SIA-Ask: keine numerischen Werte geliefert.
Der bisherige Startseiten-Client bricht nach 15 s ab. Daher können langsame Referenzantworten die Karten ausblenden. Eine Herstellerdiagnose zu Propstack-Laufzeiten oder ein historischer exakter Abrufzähler ist nicht verfügbar.

## Bestätigte Codeprobleme
1. SIA gab bei jedem fehlgeschlagenen `propertyDetailResult` HTTP 409 und behauptete, das Objekt sei nicht öffentlich. Malformed Listing JSON wurde wie eine leere Liste behandelt; beim fehlenden Listing wurde jeder erfolgreich geladene Datensatz automatisch als 410 gewertet. Eine widersprüchliche List-/Detailantwort ist keine nachgewiesene Rücknahme.
2. Referenz-Feed: Home, Stadtseiten und Profile riefen denselben Vollfeed ab, obwohl die ersten beiden keine Maklerrollen benötigen. Vollfeed paginiert bis 40 × 100, ruft Brokerliste und für fehlende Rollen Details in Achtergruppen ab. Optionales Budget 12 s / 3 s je Versuch; bisher wiederholt Timeout-Versuche und kein Broker-Cache. 
3. Öffentliche Leser: 30 s gemeinsames End-to-End-Budget; Standard 12 s je Versuch; ein Retry für 429/502/503/504 und Netzwerk/Timeout, Retry-After bis 2 s. Vercel maxDuration 60 s für SIA und betroffene Leser; allgemeiner SIA-Upstream 50 s, clientseitig 55 s, Redis-Quota 3 s je Befehl. Die Timeout-Werte werden nicht erhöht.
4. Existierende Caches: aktiver Katalog in warmem Prozess 60 s; Listen/CDN 300 s + 600 s SWR, Summary 60 s; Detail und SIA live/no-store. Verkaufte Galerien 900 s + 1800 s SWR; bestehender Sitemap-/Referenzkatalog separat mit Shared-Redis-Projektion 15 min frisch, Shared-Stale-Grenze 24 h. Der neue Kartenabruf nutzt eine strikte 60-s-Projektion und bisherige Referenz-CDN-Dauer. Bestehende Shared-Redis- und Quota-Logik unverändert.

## Änderungen
- `api/propstack-properties.js`: Statusprüfung, genau passende ID, expliziter 404/410 nur bei belegter Nichtverfügbarkeit; inkonsistente/malformed Daten und Ausfälle 502/503; keine leeren Erfolge aus ungültigen Listings.
- `api/sia-ask.js`, `assets/sia-widget.js`: 409/PROPERTY_UNAVAILABLE bzw. 503/PROPERTY_SERVICE_UNAVAILABLE. Kundenfreundliche Meldung im Widget, Entwurf erhalten, kein erfundener Preis, keine Eingabe in Gesprächshistorie, keine Quota-Belastung. Erfolgreiche Objektantwort bleibt deterministisch und frisch. Neues strukturiertes SIA-Response-Logging ohne Fragen.
- `lib/public-propstack-read.mjs`: in-flight Koaleszenz gleicher URL/Key/Policy, keine Speicherung aktiver abgeschlossener Reads, sechs gleichzeitige Abrufe pro warmer Instanz, maximal 64 wartende Reads, Deadline umfasst Wartezeit. Retry für vorübergehende 500/429/502/503/504/Netzfehler; optionaler Timeout ohne Wiederholung. Logs nur Ressourcentyp, Ergebnis, Status, Versuch und Dauer.
- `api/propstack-sold-references.js`, `lib/reference-broker-cache.mjs`: 60 min nur bestätigte ID-/Namens-/Rollenprojektionen, geschlüsselt nach API-Key-Hash, Unit-ID, Status und vorhandener Versionsangabe, maximal 4.000 Einträge. Vier parallele optionale Detailreads; nach vollständig transient fehlgeschlagener Gruppe 30 s Pause pro Instanz. Keine negativen/stale Broker-Caches; bei unvollständiger Anreicherung no-store, weiterhin öffentliche Karten. Keine rohen CRM-Daten im Cache. Ein aggregierter Warnhinweis je Request plus Zähler für tatsächliche Versuche, Cache-Hits, ausgelassene und fehlgeschlagene Abrufe.
- `assets/home-references.js`, `assets/city-properties.js`: `?cards=1` liefert bisherige Karte (id,title,city,zip,image) ohne Maklerabfrage.
- `lib/profile-reference-roles.mjs`, `assets/profile-page.js`: explizit unbekannte Verkäuferrolle niemals durch falsche primäre Maklerzuordnung ersetzen; bei fehlender Anreicherung bestehende verifizierte Profilkarten nicht überschreiben.
- QA ergänzt; SIA-Quota-Datei und sämtliche Tracking-/Form-Schreibpfade unverändert.

## Test- und Performanceergebnisse
103 Kernprüfungen + 314 gezielte bestehende Regressionen, alle bestanden (Node 24.24.0, synthetische Fixtures). Einschließlich SIA allgemeine/Objektfragen, gemischte 10er-Quota, atomare Reservierungen/Settlement, 404/410/502/503, ungültige Daten, alter Preis, Zusammenfassung paralleler Reads, Deadline, Retry-Abbruch, Broker-TTL/Einkauf/Verkauf, Galerien, Filter/Map-Daten, Detail-HTML, Kontakt-/Lead-Formulare inklusive Meta-Deduplizierung, Consent- und Tracking-Regressionen mit Mocks. Mobile Widget-Viewport-/Tastatur-/Fehlermeldungstests bestanden; echtes Browserprogramm lokal nicht startbar. Separater Playwright-Test desktop Chromium/iPhone WebKit für geschützten CI-Lauf vorbereitet (100% abgefangene Requests). Reales iPhone/Safari ist zusätzlich zu prüfen. GTM-Live-Container, externe Propstack-Automationen und Meta-Produktion wurden absichtlich nicht verändert oder mit realen Events getestet.

Synthetischer Vergleich, 24 öffentliche Referenzen, je 25 ms Provider beim Erfolg, 100 ms simulierte technische Störung pro Detail, keine CDN-Cache-Treffer:
| Szenario | Vorher | Nachher |
|---|---:|---:|
| Start-/Stadtseite | 27 Reads, 160 ms | 2 Reads, 53 ms |
| Teamprofil kalt | 27 Reads, 160 ms | 27 Reads, 237 ms |
| Teamprofil warm | 27 Reads, 160 ms | 2 Reads, 52 ms |
| Ausfall Details (alle 24 Karten bleiben) | 51 Reads, 1133 ms | 7 Reads, 179 ms |
| 12 identische gleichzeitige Reads | 12 Provider-Reads, 33 ms | 1 Provider-Read, 36 ms |
Es sind Fixture-Messungen, keine gemessenen Vercel-Produktionsantwortzeiten. Der kalte Teamprofil-Feed kann durch das geringere Parallelitätslimit langsamer werden; Warm-Cache und Home-/Stadtentlastung sollen dies im Regelbetrieb kompensieren. Serverless-Instanzen teilen diesen neuen Speicher nicht; kalte Starts bleiben.

## Erster geschützter Preview-Test
Vercel baute den ersten Branch-Commit erfolgreich. Authentisierte, ausschließlich lesende GET-Tests: Immobilienliste 200 mit 138 Treffern, Kartenfeed 200 mit 264 eindeutigen öffentlichen Referenzen (keine Brokerfelder), Galerie 200 mit 12 Karten und korrektem Folgecursor. Statisches SIA-JavaScript enthielt die neue Fehlerbehandlung. Eine Detailabfrage lieferte nach drei erfolgreichen Provider-GETs 502. Der öffentliche Listendatensatz enthielt keinen sichtbaren Status. Die neu eingeführte Pflicht eines eingebetteten Status-ID-Feldes war zu streng für den gefilterten Propstack-Listenabruf. Korrektur im Branch: explizite Widersprüche weiterhin ablehnen, vom exakt gefilterten Listendatensatz aber kein redundantes Statusfeld verlangen. Der erfolgreiche Statusfilter plus passende ID und bisherige öffentliche Kriterien bleiben Pflicht. Zusätzlicher synthetischer Regressionstest für beide Formen (Listen-/Detailstatus ausgelassen) und widersprüchliche Status-ID; 103+314 Tests nach Korrektur grün. Neuer Preview-Smoke-Test erforderlich; ursprünglicher Preview nicht zur Freigabe geeignet.

## Sieben Tage Erfolgskontrolle nach gesondert freigegebenem Livegang
1. Vor dem Merge main-SHA und aktuelles Produktionsdeployment als Rollbackanker festhalten. Vergleichsfenster: exakt sieben Tage davor / sieben Tage danach, gleiche Zeitzone, nur Production, getrennt nach Deployment. Vorher-Zahlen bei späterem Go-live neu erheben.
2. Ungefilterte Runtime-Logs nach Route/kleinen Zeitfenstern, bei 100 Datensätzen weiter unterteilen. Nach Request-IDs deduplizieren, Fehler und Warnungen getrennt. Alte Mehrfachwarnungen nicht mit neuen aggregierten Warnungen gleichsetzen: betroffene Requests pro 1000 Referenz-Invocations vergleichen; zusätzlich Detailversuche/Fehler/skips aus neuen Metriken summieren.
3. Vercel Function Invocations Count und Response Time P50/P95/P99 für SIA, Immobilien, Detailseiten, Referenzen. Propstack-Reads pro Funktionsinvocation; neue Logs zählen tatsächliche Versuche inkl. Retries, Joins separat; Cache-Hit-Rate, 503 vs 409, Referenz-Degradationen. Fehlende Messwerte ausdrücklich kennzeichnen; keine ungeprüften globalen P95 aus Stunden-P95 rechnen.
4. Täglich um 08:00 MEZ sieben Tage dokumentieren. Kritisch: jede fälschliche Nichtverfügbarkeitsmeldung, Quota-Doppelzählung, neue CRM-/Marketing-Schreibaktion, reproduzierbar falsche Maklerzuordnung oder wiederholt erhöhte P95/5xx-Rate. Bei kritischem Befund sofort eskalieren. Ziel: deutlich weniger betroffene Referenz-Requests und Propstack-Aufrufe; keine erhöhten 5xx/Quota-/Marketing-Fehler; keine relevante P95-Verschlechterung (Teamprofil kalt separat beobachten).
5. Rollback nach ausdrücklicher Freigabe: Vercel letztes verifiziertes Produktionsdeployment zurücksetzen (vorherige aktuelle ID vor Merge prüfen); zusätzlich Revert des Merge-Commits, damit nächster Build nicht erneut fehlerhaften Stand ausliefert. Kein Redis-Flush, kein Rollback von Meta/GTM oder Propstack. Nach Rollback nur lesend prüfen.

Empfehlung: erst nach geprüftem Desktop-/WebKit-Lauf und geschütztem Preview-Smoke-Test freigeben. Keine Freigabe für Merge oder Produktion aus diesem Bericht.

## Zweiter geschützter Preview-Test und weitere Optimierung
Nach Anpassung des fehlenden eingebetteten Statusfeldes: Detail- und Summary-GET jeweils HTTP 200; Detail enthält aktuellen Preis, Makler und Objektfakten. Vier erfolgreiche GETs (Status, Listing, Detail, Makler) mit summierten Providerzeiten von 1,361 s, Summary zwei GETs / 0,349 s. Neue Kartenliste: 264 eindeutige Karten, vier erfolgreiche Provider-GETs (Status plus drei Listenseiten), summiert 1,855 s; keine Makler-/Detailabfrage. Das sind einzelne Preview-Leseproben, keine Vergleichsgrundlage für den Wochen-P95. Desktop- und iPhone-WebKit-CI bestanden beide Tests im ersten Run.

Ein kalter, vollständiger Profil-Feed lieferte HTTP 200/264 Karten, 174 mit bestätigter Maklerzuordnung. Logs: 178 Detailversuche, vier am 12-s-Gesamtlimit abgebrochen, 86 wegen des Budgets ausgelassen. Damit ist der Budgeteffekt unabhängig von der Provider-Grundursache nachgewiesen. Zur weiteren Entlastung wird für den Profil-Feed (nicht für Home/Stadt) `expand=1` verwendet, analog zum bestehenden aktiven Listing-Endpunkt. Nur wenn Rollen weiterhin fehlen, folgen Einzelabfragen. Neue Metrik für am Gesamtbudget abgebrochene Reads; keine Detailstarts in den letzten 500 ms. Eine aktive Liste mit anschließendem Detail-404 wird als widersprüchliche technische Antwort behandelt. Die Wirksamkeit von `expand=1` hängt vom tatsächlichen Propstack-Response ab und wird im nächsten geschützten Preview geprüft.

## Dritter Preview-Test: Shape-Unterschied und sicherer Join
Die Propstack-API-Dokumentation bestätigt, dass `expand=1` Custom Fields einschließt (https://docs.propstack.de/reference/objekte). Die echte erweiterte Liste lieferte jedoch nicht die normalen Veröffentlichungsfelder, sodass die vorsichtige Public-Reference-Prüfung alle Zeilen ausschloss. Der dritte Preview ist deshalb ebenfalls nicht freigabefähig. Der vierte Branch-Stand verwendet die unveränderte normale Liste als einzige Autorität für Status, Bild und Karteninhalt und fragt nur fehlende Rollen gebündelt über `expand=1&property_ids=...` (bis 100 IDs pro Gruppe) ab. Verknüpfung strikt nach Index-ID; fremde IDs und expliziter Statuswiderspruch werden verworfen. Nur die sanitierte Rollenprojektion wird übernommen, keine Rohdaten. Falls ein Feld weiterhin fehlt, verbleibt der begrenzte Detail-Fallback. Neuer Regressionstest für Rollenjoin mit fehlender Status-/Bildstruktur, fremde ID und keine Einzelabfragen. Jetzt 104 Kernprüfungen, plus 314 Regressionen. 
