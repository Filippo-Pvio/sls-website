# SLS | Verfügbarkeitsprüfung im Testbetrieb

Nur in einer isolierten Vercel-Preview ausführen. Kein API-Endpunkt, kein Zeitplan, keine Änderungen an Kontakten, Merkmalen, Terminen oder Anrufen.

1. Nur audit.mjs in ein separates Build-Verzeichnis übernehmen. Node 24, leeres package.json und leeres Ausgabeverzeichnis public verwenden.
2. npm install --ignore-scripts --no-audit --no-fund playwright-core@1.55.0 @sparticuz/chromium@140.0.0
3. PROPSTACK_API_KEY aus der Preview verwenden. Keine Zugangsdaten einchecken. Lokale Tests laufen ohne Installation mit node audit.mjs --test.
4. Build mit node audit.mjs --read-only starten. Nur die leere statische Ausgabe veröffentlichen. Interne RESULT-Zeilen im zugriffsbeschränkten Buildprotokoll enthalten Objekt-IDs, keine Namen, Buchungslinks oder Schlüssel. Nur vollständig abgeschlossene Läufe mit SUMMARY auswerten.

Das Prüfintervall beginnt zur Laufzeit und endet nach 336 Stunden. Die Abfrage prüft aktivierte Objekte ohne zusätzlichen Vermarktungsfilter und die Kategorie 300 je Objekt. Ein positives Ergebnis erfordert Übereinstimmung der errechneten Zeiten mit der gerenderten Buchungsseite. Bei der letzten freien Uhrzeit wird nur die Startzeit des Formulars gezählt. Mehrere Objekte können sich einen Termin teilen. Ergebnisse je Objekt deshalb nicht als Zahl einmaliger freier Termine summieren.

SET / KEEP_ON: mindestens ein bestätigtes Angebot. REMOVE / KEEP_OFF: kein zukünftiger Termin im Fenster oder alle erkannten Angebote voll. REVIEW: unklare Daten, fehlender Link oder technische Störung ohne bestätigte Alternative. Keine automatische Ableitung von Änderungen aus Prüffällen. Eine Terminliste ohne Treffer gilt nur für die Sichtbarkeit des verwendeten Kontos. Vor einem produktiven Einsatz Berechtigungen, Grenzfälle und abgesagte Termine mit dem CRM abgleichen.
