# SLS Meta Pixel und Conversions API

Prüfstand 17.12.2026 auf Basis von main ff21f4e und dem lokalen Entwurf 24b3d1a vom 27.11.2026. Nur der Preview-Branch preview/sls-meta-capi-20261217 erzeugt /meta-pruefung/. Die Seite zeigt acht synthetische Fälle mit der echten Einwilligungslogik. Wenn die Serverprüfung ausfällt, zeigt der getrennte Lesemodus nur feste, beim Build mit dem Servercode erzeugte Beispiele. Sie werden mit einer isolierten Kopie der Browserlogik geprüft. Dieser Modus bestätigt keine Serversitzung. Sie lädt weder GTM noch Meta. Fachliche Formularschreibvorgänge sind auf diesem Branch gesperrt. Der simulierte Server liefert ausschließlich reduzierte Ereignisse. Eine Annahme durch Meta ist damit nicht belegt.

## Ereignisvertrag

Ein Lead setzt eine serverseitig bestätigte Anfrage und eine gültige Werbefreigabe voraus. Die zufällige UUID v4 wird an die Freigabeversion gebunden. Die Formulardaten bleiben im bisherigen fachlichen Prozess. Empfangende Meta-Tags bekommen nur freigegebene Kategorien und die ID. Das Ereignis heißt auf beiden Wegen Lead für den Datensatz 1405430514770033. sls_meta_event_id entspricht eventID im Pixel und event_id in der Servermeldung.

| Formular | content_name | lead_type |
| --- | --- | --- |
| Kontakt und Rückruf | contact_request_success | contact |
| Eigentümer auf den Landingpages Verkauf oder Bewertung | contact_request_success | owner |
| Käuferfinder | buyerfinder_request_success | buyerfinder |
| Angenommene Ratgeberanforderung | guide_request_success | guide |
| Neuer Suchauftrag | search_profile_success | search_profile |
| Bestätigte Objektanfrage im Echtmodus | property_inquiry_success | property_inquiry |
| Vom Versanddienst angenommene Verkaufsanalyse nach Codeprüfung | sales_report_success | sales_report |

Die Trennung erfolgt nach Formularweg. Für die spätere Auswertung je Kategorie eine Regel auf Lead und lead_type vorsehen. Keine weiteren Pixel- oder Lead-Tags anlegen. Google behält seine bestehenden sechs Ereignisnamen. Kein Nachversand bei späterer Freigabe. Ausschließlich der Backend-Erfolg zählt. Eine angenommene Mail bestätigt keine Zustellung.

## Grenzen und Voraussetzungen

Die signierte HttpOnly-Sitzung benötigt ein eigenes serverseitiges META_CONSENT_SECRET ab 32 Zufallsbytes, den Schutzspeicher und dieselbe gültige Freigaberevision. Bei Widerruf werden nachfolgende Meldungen unterbunden. Ein bereits ausgelöster Netzwerkaufruf lässt sich nicht zurücknehmen. Bei einem Verbindungsabbruch kann der Widerruf auf dem Server ausstehen. Der Browser sendet dann keine Freigaberevision mehr. Die Freigabe gilt höchstens 180 Tage. Der Formularschutz hält bestätigte Antworten bis zu 24 Stunden vor. Eine erneute Zustellung nach unklarer Antwort verwendet dieselbe ID. Im Browser werden höchstens 50 IDs im aktuellen Tab gehalten und bei Widerruf entfernt.

Der Server würde nach Aktivierung Zeitpunkt, Event-ID, Art, festen Seitenpfad, Browserkennung, Verbindungs-IP und gegebenenfalls Werbecookies übertragen. Ein gesonderter Abgleich ist deaktiviert. Der Tag unterdrückt die Meta-Initialisierung bei nicht zugelassenen URL- oder Referrer-Parametern. Dadurch können später einzelne Ereignisse nur serverseitig erscheinen.

Die Vorschau verwendet v27.0, META_CAPI_ENABLED=false und META_ADVANCED_MATCHING_ENABLED=false. Auch bei einer Fehlkonfiguration blockiert der Sender in Vercel Preview. Ausschließlich das passende META_CAPI_ACCESS_TOKEN im Secret-Speicher verwenden. Keine Zugangsdaten ins Repository oder in den Browser übernehmen.

## Prüfung und Übergang

Nach dem Website-Build die Node-Tests mit der Umgebungsvariable SLS_GTM_EXPORT als absolutem Pfad zu einem privaten vollständigen GTM-Export ausführen. Für die historische GTM-Testreihe werden auch die bisherigen privaten Exporte benötigt. Der Generator erzeugt eine neue Datei und ändert keinen Workspace.

```sh
node --test qa/*.test.mjs
node scripts/prepare-meta-capi-container.mjs "$SLS_GTM_EXPORT" /tmp/sls-gtm-entwurf.json
```

Der vollständige Export vom 17.12.2026 entspricht Version 23 vom 06.11.2026. Der Entwurf ersetzt die zwei aktiven Meta-Tags im Bestand, legt das alte Borlabs-Tag still und ergänzt zwei Datenschichtvariablen. Alle Auslöser und unabhängigen Tags bleiben erhalten. Vor einer Übernahme den Live-Export und offene Workspace-Änderungen erneut abgleichen. Nur auf aktuellem Stand zusammenführen. Die bisherige Website und das bisherige GTM dürfen nicht getrennt auf den neuen Stand wechseln.

Vor einer späteren Freigabe die Einstellungen des eigenen Pixels einschließlich automatischer Felderkennung und möglicher GA4-Verknüpfungen, die Einwilligungstexte sowie die Objektanfragen mit testMode=false gesondert prüfen. Meta-Empfang und Deduplizierung erfordern eine separat freigegebene Prüfung. Nichts automatisch veröffentlichen.
