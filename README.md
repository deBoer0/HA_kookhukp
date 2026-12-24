# Kookhulp

Een kookapp binnen Home Assistant. Dit is stap 1: een gedeelde boodschappenlijst die ook zonder bereik werkt. Recepten, weekplanning en voorraad volgen later.

- Wijzigingen verschijnen direct op de andere telefoon.
- Zonder bereik kun je de lijst openen, aanvullen en afvinken. De telefoon verstuurt dat zodra er weer verbinding is en de app openstaat.
- Iedereen logt in met het eigen Home Assistant-account.

## Installeren

Nodig: Home Assistant 2026.10 of nieuwer. Maak eerst een back-up.

1. Voeg deze repository in de Marketplace (HACS) toe als aangepaste repository, type **Integratie**, en download Kookhulp.
2. Herstart Home Assistant.
3. Ga naar **Instellingen → Apparaten & diensten → Integratie toevoegen** en kies **Kookhulp**.

Kookhulp staat daarna in het zijmenu, ook in de companion app. Die ingang heeft verbinding nodig.

## Op het startscherm van een Android-telefoon

Alleen dit pictogram opent ook zonder bereik.

1. Open in Chrome `https://<jouw externe adres>/kookhulp-app/`. Gebruik het adres dat met `https://` begint, bijvoorbeeld dat van Home Assistant Cloud. Via `http://` staat Android offline openen niet toe.
2. Log in met je eigen account.
3. Kies in het menu van Chrome **Toevoegen aan startscherm** en dan **Installeren**.

Controle: zet de telefoon in vliegtuigstand, sluit de app en open hem opnieuw. De lijst moet er dan staan.

## Gegevens

Alles staat in `kookhulp/kookhulp.db` in de configuratiemap van Home Assistant en gaat mee in back-ups daarvan. Vlak voor elke back-up maakt Kookhulp een kopie, `kookhulp-backup.db`. Is de database beschadigd, dan gaat Kookhulp bij het starten verder met die kopie. De gegevens blijven staan als je de integratie verwijdert.

## Ontwikkelen

| Map | Inhoud |
| --- | --- |
| `custom_components/kookhulp` | De integratie: database, websocket-opdrachten en de gebouwde app |
| `frontend` | De broncode van de app (TypeScript, React) |
| `tests` | Tests van de integratie |

```sh
# Integratie (Python 3.14)
pip install -r requirements-dev.txt
pytest

# App; de build komt in custom_components/kookhulp/app en hoort bij de commit
cd frontend
npm ci
npm test
npm run build
```
