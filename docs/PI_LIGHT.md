# Die Lampen: Raspberry Pi → Bluetooth → EGLO Connect.z (2026-12-26)

Sein Ziel: die EGLO-Connect.z-Lampen **ein/aus** machen, irgendwann ausgelöst vom **Start der Morgenroutine**.

## Warum ein Pi dazwischen

- Die Lampen sprechen **Zigbee 3.0 / Bluetooth** — kein WLAN. Die AwoX-/EGLO-Connect-App redet sie per Bluetooth
  vom Handy an: eine Insel.
- Der **Echo Dot hat kein Zigbee** (das haben nur Echo 4. Gen, Echo Plus, Echo Show 10 3. Gen) — Alexa kann die
  Lampen also nicht direkt erreichen. In seinem Alexa-Konto: 1 Echo, 0 Smart-Home-Geräte.
- Der **Pi mit Bluetooth** steht in der Wohnung und ist immer an. Er ist die Brücke — und die App muss ihn nicht
  erreichen können: **der Pi ruft nach draußen** (kein Port-Forwarding, kein Tunnel).

```
App  ──POST /api/routine/light {action:"on"}──►  device_commands  ◄──GET /api/widget/light?token=…──  Pi
                                                    (5 Min gültig)        ──BLE──►  Lampe
```

## App-Seite (fertig)

| Teil | Wo |
|---|---|
| Befehlstabelle | `device_commands` (Migration 0065), `expires_at` = 5 Minuten, `claimed_at` = einmalig |
| Befehle legen/annehmen/abschließen | `src/lib/device-commands.ts` |
| Der Pi holt + meldet | `GET/POST /api/widget/light?token=<INGEST_TOKEN>` |
| Die Knöpfe im Routine-Tab | `GET/POST /api/routine/light`, Karte `LightControl` |
| Morgenroutine | `POST /api/routine/start` legt den Befehl mit ab (Setting `morning_light_action`: `on`/`off`/leer) |

**Der 5-Minuten-Deckel ist Absicht:** ein „Licht an" von 07:00 darf nicht um 09:00 ausgeführt werden, weil der Pi
aus war. Abgelaufene Befehle werden nicht mehr ausgeliefert.

## Pi-Seite (du)

### 1. Bridge-Skript

`pi/nova-light-bridge.mjs` (eine Datei, keine Abhängigkeiten außer Node ≥ 18) auf den Pi kopieren:

```
scp pi/nova-light-bridge.mjs pi@<ip-des-pi>:~
```

Es fragt alle 2 Sekunden nach und führt bei einem Befehl **deine** zwei Shell-Kommandos aus (`LIGHT_ON`,
`LIGHT_OFF`). Was in diesen Kommandos steht, hängt davon ab, wie du die Lampen vom Pi aus schaltest (Schritt 2).

```
NOVA_URL=https://personal-assistant-two-pi.vercel.app \
NOVA_TOKEN=<INGEST_TOKEN aus .env.local> \
LIGHT_ON="<dein-an-kommando>" \
LIGHT_OFF="<dein-aus-kommando>" \
node ~/nova-light-bridge.mjs
```

Dauerbetrieb: `pm2 start nova-light-bridge.mjs --name nova-light` oder eine systemd-Unit.

Den `INGEST_TOKEN` bekommst du lokal aus `.env.local` (dieselbe Schreibmarke, die die Android-App benutzt).

### 2. Wie der Pi die Lampe schaltet — der Teil, der zu prüfen ist

Die EGLO-Connect.z-Lampen sind Zigbee-3.0-Geräte, die AwoX-App spricht sie per **Bluetooth-Mesh** an. Für den Pi
gibt es zwei realistische Wege; ich konnte beide von hier aus **nicht** testen (kein Pi, keine Lampe):

**a) Home Assistant + AwoX/EGLO-BLE-Integration (empfohlen, weil danach alles REST ist)**

- Home Assistant auf dem Pi (Docker oder HA OS), Bluetooth aktiviert.
- Die Community-Integration für **AwoX Smart Control / EGLO Connect** (BLE-Mesh) einrichten. Die Mesh-Geräte
  brauchen ein **Mesh-Passwort**, das beim Pairing gesetzt wird — wenn die Lampen schon in der AwoX-App hängen,
  muss man sie dafür meist zurücksetzen und neu einlernen.
- Danach sind die Lampen in HA Entitäten (`light.…`), und die beiden Kommandos sind:
  ```
  LIGHT_ON="curl -s -X POST -H 'Authorization: Bearer <HA_TOKEN>' -H 'Content-Type: application/json' -d '{\"entity_id\":\"light.<name>\"}' http://127.0.0.1:8123/api/services/light/turn_on"
  LIGHT_OFF="… /light/turn_off"
  ```
- Vorteil: Farbe/Helligkeit/Dimmung gehen später genauso (weitere `curl`-Zeilen oder eine kleine `nova-light`
  Funktion), und der Pi-Teil bleibt eine Zeile pro Aktion.

**b) Python-Bibliothek für AwoX-BLE-Mesh direkt**

Es gibt Community-Bibliotheken, die das AwoX-BLE-Mesh ohne Home Assistant ansprechen. Dann sind `LIGHT_ON`/`OFF`
zwei `python3 …`-Aufrufe. Weniger Software, aber mehr Gefummel mit Mesh-Passwort und Verbindungsabbrüchen.

**Reichweite:** BLE trägt in der Wohnung oft nur durch eine Wand. Wenn der Pi nicht sauber durchkommt, ist der
Zigbee-Stick (10–20 €) der nächste Schritt — dann redet der Pi Zigbee statt BLE, und die Lampen meshen untereinander.

### 3. Testen

1. Im **Routine-Tab** auf **Licht an** — die Karte zeigt „Wartet auf den Pi …" solange der Befehl offen ist.
2. Innerhalb von ~2 s sollte die Lampe angehen und die Zeile auf „Zuletzt: an · gerade eben" springen.
3. Steht dort „der Pi meldet einen Fehler", steht die Meldung darunter (das, was dein Kommando auf stderr sagt).
4. Dann **Morgenroutine starten** — Licht + Playlist gehen zusammen raus.

Wenn die Karte dauerhaft „Wartet auf den Pi" zeigt, läuft die Bridge nicht (oder `NOVA_TOKEN` ist falsch — dann
antwortet die Route mit 401, und die Bridge loggt das).
