# SLS Terminmerkmal

Eigenständiges Vercel-Projekt sls-telli-sync, Region fra1, Node 22.
Nur den Inhalt dieses Ordners veröffentlichen. Die Website und telli selbst sind unabhängig davon.
Production benötigt PROPSTACK_API_KEY und CRON_SECRET als geschützte Werte.
Die Tests verwenden ausschließlich lokale Testdaten. Ein Build ändert keine Objekte.

Vercel Cron ruft /api/sync alle 15 Minuten auf. Für die Funktionsprüfung in Vercel unter
Settings → Cron Jobs den Eintrag ausführen. Zum Anhalten den Cron im isolierten Projekt deaktivieren.
Keine Schlüssel in URLs einfügen. Änderungen nur nach Prüfung des GitHub-Diffs ins Projekt übernehmen.

Die Grundmenge besteht aus nicht archivierten Objekten mit aktiviertem Assistenten und
Objekten mit dem Terminmerkmal 769862 einschließlich archivierter Objekte.
Nur ein aktives Objekt mit Status Vermarktung kann das Merkmal erhalten.
Eine Vermarktungspause schließt das Objekt auch bei vorhandenen Terminen aus.
Bei einem unklaren Abruf bleiben die Merkmale unverändert.
Geprüft werden neutrale Massentermine des Typs 321136 im rollierenden 336-Stunden-Fenster.
Die Buchungsseite muss zu Objekt und berechneten freien Zeiten passen.
Vor dem PUT werden die Objektmerkmale noch einmal über zwei Lesewege verglichen.
Der PUT übergibt nur die aktualisierte Liste der group_ids. Es gibt keine atomare
Sperre gegen parallele Änderungen in Propstack. Rücklesen und erneute Bestandsprüfung
erkennen Abweichungen. Bei Fehlern keine blinde Wiederholung des PUT.

Pro Lauf START, VERIFIED je Änderung, RESULT und SUMMARY prüfen. DIAG erfasst Lesefehler
und RECOVERED. Fehler mit REVIEW oder drift sowie ABORT prüfen. HTTP 207 zeigt
Prüfbedarf, HTTP 500 einen abgebrochenen Lauf an. Ein neuer Lauf berechnet den aktuellen
Zustand neu. Die Zeitsteuerung läuft unabhängig von der 48-Stunden-Kontrolle weiter.

Das Projekt hat einen privaten Blob-Speicher in Frankfurt (BLOB_READ_WRITE_TOKEN).
Die Zustandsdatei enthält die zuletzt geprüften internen Objekt-IDs, eine befristete
Laufsperre und maximal 208 Viertelstunden mit Zählern und SLS-Nummern der Änderungen,
Pausen und Prüffälle. CONTROL fasst die letzten 192 Zeitfenster zusammen.
Der Suchfilter group allein war bei der Inbetriebnahme unvollständig. Deshalb liest
der Dienst zusätzlich zuletzt geänderte Objekte und bisher erfasste IDs nach.
Bei Sammelterminen ist das Hauptobjekt nicht zwingend das geprüfte Objekt.
Die Zuordnung erfordert die gefilterte Terminabfrage und die genaue SLS-Nummer
auf der zugehörigen Buchungsseite.
