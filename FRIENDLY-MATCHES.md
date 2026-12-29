# Automatische Friendly-Match-Statistiken

Der normale Start mit `npm start` aktiviert den Feed für EA-Club **18360** (Loco Squad, `common-gen5`) in Discord-Kanal **1559992305467916399**.

Der Bot prüft täglich von **20:00 bis 04:00 Uhr Europe/Berlin** alle zehn Minuten, mit einer Abschlussprüfung um 04:00. Sommer- und Winterzeit werden automatisch berücksichtigt. Es werden alle neuen verfügbaren Freundschaftsspiele aus diesem Abend chronologisch veröffentlicht, nicht nur das jeweils letzte Spiel. Beim Start während des Zeitfensters werden die verfügbaren Spiele seit 20 Uhr nachgeholt. Ältere Abende und Spiele außerhalb des Zeitfensters werden nicht veröffentlicht.

Jedes Match bekommt eine Nachricht mit fünf Embeds:

1. Ergebnisgrafik ganz oben: Loco-Logo links, Endergebnis mittig, Gegnerlogo rechts.
2. Darunter Torschützen, Vorlagen, offizieller EA-Man-of-the-Match und Teamwerte (Schüsse, Passquote, durchschnittliches Rating, Tackle-Quote, erfolgreiche Pässe, Paraden).
3. Spielertabelle Loco Squad mit kleinem Teamlogo mit Position, Rating, Toren, Assists, erfolgreichen/versuchten Pässen und Passquote.
4. Gleiche Tabelle für den Gegner, ebenfalls mit kleinem Teamlogo.
5. Matchanalyse für Loco Squad: Mittelfeldaufbau, Abschlussausbeute, Defensive und Torwart, jeweils mit konkreten Zahlen und einer begrenzten Einordnung dieses Spiels.

Logos stammen aus den EA-Wappen-Assets. Wenn EA kein passendes Bild liefert, zeigt die Grafik die Teaminitialen. Fehlende Werte erscheinen als „–“. Teamquoten werden aus den summierten Spielerwerten berechnet, nicht als Durchschnitt der individuellen Quoten. Spielzeit entspricht dem längsten von EA gelieferten `secondsPlayed`/`gameTime`-Wert, auf Minuten gerundet. MOTM wird ausschließlich anhand der EA-Markierung angezeigt.

Die EA-Anfragen verwenden den bestehenden Client samt Zeitlimit, Anfrageabstand und Wiederholungen. `maxResultCount=50` wird angefragt; EA kann dennoch weniger Spiele zurückgeben. Spiele, die EA zwischen zwei Prüfungen bereits aus seiner Historie entfernt, lassen sich damit nicht garantiert nachholen.

Doppelte Veröffentlichungen werden durch Match-IDs in `data/friendlyMatches.json` verhindert. Vor jeder Abfrage wird zusätzlich der jüngste Discord-Verlauf auf eigene Match-Nachrichten geprüft, auch wenn die lokale Datei durch ein Deployment verloren gegangen ist. Nach einem unklaren Sendefehler wird der nächste Versuch ebenfalls zuerst mit dem Kanal abgeglichen. Ein beschädigter Speicher wird nicht stillschweigend gelöscht.

Der Bot braucht im Zielkanal „Kanal ansehen“, „Nachrichtenverlauf anzeigen“, „Nachrichten senden“, „Links einbetten“ und „Dateien anhängen“. Die Speicherdatei sollte auf einem persistenten Volume liegen. Optional setzt `DATA_DIR` den Speicherordner für diesen Feed. Es wird kein Discord-Token oder zusätzlicher API-Key benötigt, außer dem bereits konfigurierten Bot-Token.

Prüfen: `npm test`. Ein Vorschau-Rendering wird mit echten EA-Response-Strukturen in den Tests geprüft. Nach einem Deployment lassen sich Aktivierung und neue Posts an den Logzeilen mit `[friendly-matches]` erkennen.

## Einmalige Vorschau vom 14.10.2026

Auf Nutzerwunsch wird Match `99102133640243` (Loco Squad 0:4 TSG Purion) einmal außerhalb des Abendfilters berücksichtigt. Der kurzlebige Auftrag in `friendly-matches/preview-request.json` läuft am 14.10.2026 um 22:30 Uhr deutscher Zeit automatisch aus. Normale Match-ID-Speicherung und Discord-Verlaufsabgleich verhindern doppelte Posts. Danach bleibt ausschließlich der normale Zeitplan aktiv.

Layout 2 setzt das Ergebnisbild in ein eigenes erstes Embed, damit Discord es vor den Statistikfeldern zeigt. Die bereits veröffentlichte einmalige Vorschau wird vor Ablauf des Vorschauauftrags bearbeitet, ohne ein weiteres Match zu posten.

Die geprüften EA-Matchantworten liefern `pos` nur als `goalkeeper`, `defender`, `midfielder` oder `forward`. Formation und exakte Slots wie RM, RDM oder LS sind darin nicht enthalten. Die Anzeige bleibt daher TW/ABW/MIT/ANG; aus der Anzahl der Spieler oder deren Archetypen wird keine Formation geraten.

## Spielzeit und vorzeitiges Ende

Die maximale positive Spielzeit der Spieler wird in Grafik und Statistiktext in gerundeten Ingame-Minuten angezeigt. Kurze Einsatzzeiten einzelner Spieler markieren ein durchgespieltes Match nicht als Abbruch. Wenn die maximale Spielzeit unter 90 Minuten liegt, erscheint „Vorzeitig beendet nach ca. … · EA-Wertung …“. Ein gesetztes `winnerByDnf` erzeugt „Abbruch von EA gemeldet“, auch bei 90 oder mehr Minuten. Fehlen positive Spielzeitwerte, wird keine Dauer oder vorzeitige Beendigung erfunden.

Das ist eine Erkennung anhand der gelieferten Daten, keine sichere Aussage über Quit, Verbindungsabbruch oder andere Ursachen. Der Stand beim Abbruch wird nicht aus den individuellen Torschützen rekonstruiert, weil beispielsweise Eigentore und Wertungstore dabei fehlen können. Das von EA gelieferte Ergebnis bleibt maßgeblich.

## Matchanalyse

Der Analyse-Embed steht hinter der Gegner-Spielertabelle. Er verwendet ausschließlich das jeweilige Match, keinen historischen Vergleich. Die Texte sind aus Zahlen abgeleitete feste Regeln, keine erfundenen Beobachtungen von Spielszenen. Beim Mittelfeld werden erfolgreiche und versuchte Pässe summiert. Unter 75 % wird auf mindestens jeden vierten nicht angekommenen Pass hingewiesen; ab 90 % auf hohe reine Passsicherheit. Diese Einordnung belegt keine Progression oder Kreativität. Abschlussausbeute ist Teamtore/Schüsse. Wenn Teamtore, Spielertore und Schüsse nicht zusammenpassen, wird keine Ausbeute bewertet. Chancequalität oder xG liefert der geprüfte Abruf nicht.

Defensive Einordnung nutzt Gegenabschlüsse, Gegentore und erfolgreiche Tacklingversuche aller eigenen Spieler. Die Verteidigung wird nicht pauschal für Team-Gegentore verantwortlich gemacht. Torwarttexte unterscheiden fehlende Keeper, volle oder kurze Einsatzzeit und mehrere Keeper. Gegentore werden bei unklarer Einsatzzeit nicht einem Spieler zugeordnet. Es wird keine vermeintliche Fangquote aus allen gegnerischen Schüssen berechnet. Abbruchspiele und Spiele ohne positive Dauer bekommen einen Hinweis statt normaler Leistungsbewertung.

## Nachpflege vorhandener Matchposts

Bei jeder aktiven EA-Prüfung gleicht der Bot bereits veröffentlichte Match-IDs mit den noch verfügbaren EA-Matches ab. Fehlt einem passenden eigenen Post die Matchanalyse, wird sie als letzter Embed an dieselbe Nachricht angehängt. Vorhandene Embeds und Anhänge bleiben erhalten. Autor und Match-ID müssen übereinstimmen. Der Kanalverlauf und gespeicherte Layoutversion verhindern doppelte Ergänzungen nach Neustarts. Fehlgeschlagene Änderungen werden bei der nächsten Prüfung erneut versucht. Für Matches, deren Daten EA nicht mehr liefert, wird keine Analyse erfunden. Es werden 50 Matches angefragt; die tatsächliche Zahl hängt von EA ab.

## Korrektur doppelter Bildergalerien

Layout 5 stellt beim Bearbeiten die `attachment://`-Verweise für Bilder und Thumbnails wieder her. CDN-URLs aus empfangenen Discord-Embeds werden anhand der bestehenden Anhänge zu deren Dateinamen zurückgeführt. Die vorhandenen Anhänge werden über ihre IDs behalten, nicht erneut hochgeladen. So erscheinen sie ausschließlich an der vorgesehenen Embed-Stelle. Auch bestehende eigene Matchposts ohne noch verfügbare EA-Daten können hinsichtlich der Bildverweise repariert werden. Neue Posts verwenden bereits `attachment://`-Verweise.

## Matchanalyse v2: Beide Teams und individuelle Auffälligkeiten

Die Analyse betrachtet Mittelfeldpässe, Abschlussausbeute, zugelassene Schüsse, Team-Tacklings und die erfassten Torwarte beider Mannschaften zusammen. Pro Bereich können bis zu zwei eigene Spieler mit Zahlen genannt werden. Passhinweise benötigen mindestens zehn Versuche; ein auffälliger schwacher Passwert zusätzlich mindestens drei nicht angekommene Pässe und unter 85 % Quote, ein positiver Passhinweis mindestens 90 %. Individuelle Tacklinghinweise benötigen mindestens fünf Versuche, negative Auffälligkeiten unter 50 %, positive ab 70 %. Abschlussansätze ohne Treffer benötigen mindestens drei eigene Schüsse. Diese Regeln kennzeichnen Auffälligkeiten, nicht automatisch Ursachen oder Fehler. Namen werden als EA-Namen escaped und erzeugen keine Discord-Pings. Exakte LS/RS-Slots werden nicht erfunden.

Das Fazit nennt höchstens zwei anhand des Spiels begründete Prüfpunkte. Es gibt keinen historischen Vergleich und keine aus Gesamtschüssen abgeleitete Torwart-Fangquote. Kurze Einsätze, mehrere Keeper, fehlende Werte, Wertungs-/Eigentorabweichungen und vorzeitige Enden werden berücksichtigt. Alle fünf Themenfelder teilen sich das verbleibende Discord-Textbudget; bestehende Ergebnis-/Statistikfelder bleiben erhalten. Noch über EA verfügbare Spiele mit älteren Analyse-Embeds werden am bestehenden Post aktualisiert. Dabei bleiben die reparierten `attachment://`-Bildverweise erhalten.

## Mindestspielzeit: 50 Minuten

Einzelposts setzen mindestens 3.000 positive Ingame-Sekunden voraus. 49:59 wird trotz gerundeter Anzeige von 50 Minuten nicht veröffentlicht; genau 50:00 wird berücksichtigt. Ohne nachweisbare Dauer wartet der Bot auf vollständigere EA-Daten. Die einmalige Vorschau unterliegt derselben Grenze.

Bereits veröffentlichte eigene Matchposts unter 50 Minuten werden bei der nächsten aktiven Prüfung entfernt. Dafür müssen Autor und Match-ID stimmen und entweder exakte EA-/gespeicherte Sekunden oder eine alte Spieldauerangabe unter 50 Minuten vorliegen. Unbekannte Dauer führt nicht zur Löschung. Entfernte Match-IDs bleiben gegen erneutes Posten gespeichert. Die übrigen Beiträge erhalten die aktuelle Analyse, soweit EA ihre Daten noch liefert. Wochenarchiv und Formkurven behalten ihre eigenen bisherigen Regeln.

## Layout 6 und Analyse v3

Die Analyse bewertet Loco Squad. Gegnerwerte beeinflussen weiterhin die Einordnung von Passsicherheit, Abschlussausbeute, Tacklings, Schussbilanz und Keeperaktionen. Eigene Zahlen und eigene Spieler stehen im Text; separate Gegnerstatistikblöcke und Gegner-Spielernamen entfallen im Analyse-Embed. Ergebnis und beide Spielertabellen bleiben vollständig erhalten.

Bestehende Beiträge erhalten einmalig alle drei frisch gerenderten PNGs samt den fünf Embeds, sofern das Match noch über EA verfügbar ist. Dabei wird dieselbe Nachricht bearbeitet. Ohne EA-Daten werden die drei noch vorhandenen Originalanhänge erneut hochgeladen und in ihren jeweiligen Bild-Embeds verknüpft. Sind weder Matchdaten noch die drei Originaldateien vorhanden, kann der Bot fehlende Bilder nicht rekonstruieren. Die Migration bleibt dann offen. Normale Analyseänderungen laden vorhandene Bilder ebenfalls in derselben Bearbeitung erneut hoch, damit `attachment://` auf tatsächliche Uploads verweist. Es wird keine zusätzliche Bildergalerie angelegt.

## Detaillierte Analyse v5 und unsichtbare Positionszuordnung

Jeder von EA erfasste Spieler erhält eine Einzelübersicht, auch ohne Positionsverknüpfung und ohne Ereignisdaten. Fehlende Passrichtungen, Flanken und Luftduelle werden ausdrücklich als nicht verfügbar ausgewiesen. Ereigniszähler werden nur bei vollständig lesbaren Feldern verwendet; Passrichtungen müssen zusätzlich zu den normalen Passsummen passen.

Finale Aufstellungen enthalten Datum, Start, Veröffentlichungszeit und Discord-Positionszuordnungen als unsichtbaren PNG-tEXt-Chunk `loco-lineup-v2`. Pixel und sichtbare Ausgabe bleiben unverändert. Es wird kein öffentliches Positions-Embed mehr gesendet. Der Aufstellungsbot bereinigt beim Start die bisherigen eigenen Positions-Embeds in den jüngsten 100 Nachrichten beider finaler Kanäle: Daten werden aus dem damaligen Embed ins damalige Bild übernommen, nicht aus dem aktuellen Panelzustand. Falls der Bilddownload scheitert, wird die sichtbare Liste trotzdem entfernt; die Grafik bleibt erhalten und die Auswertung verwendet gegebenenfalls die EA-Gruppe.

Der Secretary liest die finalen PNG-Anhänge beider bekannter Kanäle und verknüpft EA-IDs aus dem Power Ranking mit den enthaltenen Discord-IDs. Nur passende finale Veröffentlichungen vor dem Match kommen in Frage. Die Abendzuordnung gilt 20:00 bis 04:00 Europe/Berlin, einschließlich nach Mitternacht eingetragener Cup-Starts wie 00:15. Vorläufige Aufstellungen werden ignoriert. Aushilfen und andere nicht zugeordnete Spieler werden mit EA-Namen, EA-Gruppe und allen verfügbaren Werten ausgewertet. Eine Aufstellungsposition bleibt eine geplante Position, kein Nachweis eines ungemeldeten Positionswechsels innerhalb derselben EA-Gruppe.

Die Kanalhistorie wird höchstens alle zehn Minuten pro Abend geladen, Bildmetadaten werden im Speicher zwischengespeichert. Legacy-Embeds werden während der Migration weiterhin gelesen. Club-ID bleibt 18360. Der befristete einmalige Vorschautest läuft mit Analyse v5 und aktualisiert den letzten verfügbaren Friendly-Post ohne Duplikat.

## Bildreparatur und Analyse v6

Alle drei zuletzt am 24.10. abgerufenen echten Friendlies (IDs 132212995990358, 132304444970164, 132142687750376) enthalten normale Spielerwerte, jedoch ausschließlich leere `match_event_aggregate_0..3`. Die Daten zur einmaligen Reparatur stehen in `friendly-matches/repair-matches.json`. Es werden keine Passrichtungen oder Luftduelle erfunden. Die Analyse ergänzt aus den normalen Pass-, Abschluss-, Tackling- und Torwartwerten konkrete, vorsichtig formulierte Hinweise.

Das Bildlayout v9 verwendet match- und versionsspezifische Dateinamen. Bei einer Reparatur werden drei vollständige PNG-Buffer zusammen mit genau passenden Bildverweisen atomar hochgeladen. Unvollständige Payloads werden vor der Bearbeitung abgewiesen. Bereits vorhandene Uploads behalten bei sonstigen Bearbeitungen ihre IDs und direkten CDN-Verweise; ablaufende CDN-URLs werden nicht als neue Dateien erneut hochgeladen. Die Verlaufsprüfung erkennt fehlende Bildanhänge oder Bildslots und fordert eine Reparatur an.

EA-Rohantworten werden für 30 Tage in `friendlyMatches.json` unter `matchCache` gespeichert. Damit können Grafiken und Analysen auch nach Ablauf des kurzen EA-Verlaufs erneut aufgebaut werden. Der einmalige Vorschauauftrag v6 startet auch außerhalb des Abendfensters; die drei bekannten Posts werden anhand ihrer Match-IDs repariert und nicht doppelt gepostet.


### Darstellung ab Layout 10 / Analyse 7
Ergebnis und Logos stehen über einem grafischen Teamvergleich für Schüsse, Passquote, angekommene Pässe, Tacklingquote, Durchschnittsnote und Paraden. Grün zeigt Loco, Orange den Gegner. Fehlende Werte werden als Strich dargestellt; bei 0:0 bleiben beide Balken leer. Es bleiben drei Bilddateien, damit die bestehende Reparatur der Ergebnis- und Bewertungsgrafiken funktioniert. Torschützen, Vorlagen und MotM stehen im Text unter der Grafik.

Die Analyse enthält fünf Teamabschnitte (Aufbau, Chancenverwertung, Defensive, Torwart, Schwerpunkte), keine erneute Spielerliste und keine Aufschlüsselung nach Passrichtungen. Die Gegnerwerte dienen als Vergleich. Einzelne auffällige Beiträge können im Text genannt werden.

Späte 3:0-/0:3-Wertungen: Bei maximaler Spielerzeit von 90:00 bis vor 95:00 und vollständigen, gleichen Spielertorsummen wird ein Remis abgeleitet (auch 0:0). Der genaue Sekundenwert entscheidet. Original-EA-Wertung bleibt als eaGoals erhalten und wird angezeigt. KI-Tore und Eigentore können fehlen; dies ist eine Heuristik, kein bestätigter Spielstand. Frühere Abbrüche, ungleiche oder fehlende Tore und Verlängerung werden nicht umgewertet. Beide Clubs verwenden dieselbe Logik; Wochenbilanz zählt solche Remis als regulär. Vorhandene Rohdaten im 30-Tage-Cache werden erneut ausgewertet; Matchgrafiken erhalten Layout 12. Bereits veröffentlichte Wochenberichte werden nicht erneut versendet.

EA-Abruf läuft über Python 3 (urllib, Browser-Header) mit unverändertem Roh-JSON, Timeout und begrenzter Ausgabe. Der Bot bleibt JavaScript. Dockerfile installiert beide Laufzeiten. Der bestehende Connect-Cache bleibt Fehler-Fallback.


## Genaue Positionen für beide Vereine (Layout 13)

Die aktive Veröffentlichungsroutine ergänzt jetzt nach dem Größenabruf die geplante Position aus der finalen Aufstellung. Loco Squad und Locolinho verwenden getrennte Liga-/Cup-Kanäle und getrennte Power-Ranking-Verknüpfungen. Die EA-Spieler-ID hat Vorrang; fehlt sie, ist ein eindeutiger normalisierter EA-Name möglich. Mehrdeutige Zuordnungen und Widersprüche zur EA-Positionsgruppe behalten die EA-Gruppe. Spieler ohne Zuordnung und sämtliche Gegnerwerte bleiben vollständig erhalten. Die genaue Position beschreibt die Aufstellung, nicht erkannte Positionswechsel im laufenden Spiel.

Bei mehreren Aufstellungen am selben Abend wird die zeitlich nächste Startzeit gewählt (höchstens 60 Minuten Vorlauf für Vorbereitungsspiele), bei gleicher Startzeit die zuletzt vor dem Match veröffentlichte Version. Ein nicht lesbarer Kanal blockiert die anderen Kanäle nicht. Verfügbare bestehende Statistikposts werden über die normale Layout-Nachpflege aktualisiert. Pro Match wird die Zahl der zugeordneten Positionen ohne Spielernamen protokolliert.


## Aushilfen ohne EA-Verknüpfung (Layout 14)

Nach dem direkten EA-Abgleich kann pro Positionsgruppe genau ein verbleibender Spieler die genau eine verbleibende Position erhalten. Voraussetzung: Die Anzahl der von EA erfassten Spieler entspricht in dieser Gruppe genau den in der finalen Aufstellung besetzten Positionen. Eine bereits vorhandene EA-Verknüpfung oder ein abweichender Discord-Eintrag verhindert die eindeutige Restposition nicht mehr. Mehrdeutige EA-Identitäten und explizite Widersprüche zwischen einer bekannten Aufstellungsposition und der EA-Gruppe bleiben ausgeschlossen. Bei mehreren offenen Positionen oder zusätzlichen/fehlenden Spielern bleibt die EA-Gruppe stehen. Das gilt unabhängig für Torwart, Abwehr, Mittelfeld und Angriff und für beide Vereine. Es werden keine dauerhaften EA-Verknüpfungen für Aushilfen angelegt. Intern kennzeichnet `lineupPositionSource` direkte Zuordnungen (`ea-link`) bzw. abgeleitete Restpositionen (`remaining-slot`). Beim Start innerhalb von 20–04 Uhr werden die tatsächlichen Leserechte beider Aufstellungskanäle je Club geprüft und der letzte gespeicherte Spielbericht ausschließlich lesend zugeordnet. Außerhalb dieses Zeitfensters entfällt diese Prüfung.


## Nachträgliche EA-Zuordnungen und bestehende Posts

Für gespeicherte Spiele der letzten 72 Stunden werden die Positionen auch nach Veröffentlichung alle zehn Minuten erneut gegen die aktuellen EA-Verknüpfungen geprüft. Eine sortierte Signatur aus Spieler-ID und Position verhindert wiederholte Bild-Uploads ohne Änderung. Bei geänderten Positionen werden die drei Bilder im bestehenden eigenen Matchpost ersetzt. Diese Nachpflege erfolgt ausschließlich im normalen Zehn-Minuten-Lauf zwischen 20 und 04 Uhr Europe/Berlin. Außerhalb dieses Zeitfensters gibt es keine zusätzlichen Positionsprüfungen. Fehlgeschlagene Änderungen bleiben erneut prüfbar; ein vorübergehend fehlender Aufstellungssnapshot löscht keine vorhandenen Positionen.
