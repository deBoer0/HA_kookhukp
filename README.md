# Kookhulp

Een kookapp binnen Home Assistant, met een gedeelde boodschappenlijst, eigen recepten, een weekplanning en de voorraad in huis.

- Wijzigingen verschijnen direct op de andere telefoon.
- De boodschappenlijst is ingedeeld per winkel, zoals supermarkt, slager en kaasboer. Sleep een product naar een andere winkel, of kies die bij het potlood; de app onthoudt dat voor de volgende keer. Ook de volgorde binnen een winkel sleep je zelf, bijvoorbeeld zoals je er doorheen loopt. Bij “Winkels aanpassen” voeg je winkels toe, hernoem je ze of verwijder je ze.
- Zonder bereik kun je de lijst openen, aanvullen en afvinken. De telefoon verstuurt dat zodra er weer verbinding is en de app openstaat.
- Recepten reken je om naar een ander aantal porties. Recepten en planning kun je zonder bereik lezen; opslaan heeft verbinding nodig, zodat er geen twee versies van een recept ontstaan.
- Een recept is voor ontbijt, lunch, avondeten of dessert, of voor meer dan een daarvan. Een saus is een eigen soort en staat daardoor niet tussen de maaltijden. Bij een recept geef je aan welke sauzen erbij passen. Bij het inplannen kies je daaruit, of een andere, voor evenveel personen; die tellen mee voor de boodschappen, de voorraad en het ontdooien. De receptenlijst is daarop te filteren, en bij het inplannen staan de recepten die bij de maaltijd passen.
- Bij het inplannen stel je in voor hoeveel porties jullie meestal koken. Een nieuwe maaltijd begint daarmee, en de hoeveelheden uit het recept rekent de app om.
- Maak je een recept altijd net anders, maak er dan een variant van. Die hoort bij het hoofdrecept en is bij het inplannen te kiezen.
- Een recept kan een ingrediënt van een ander recept zijn, zoals pastasaus in pasta bolognese. Voor de boodschappen en de voorraad telt de app dan de ingrediënten van beide.
- Recepten deel je als bestand, los per recept of allemaal tegelijk, bijvoorbeeld via WhatsApp. Wie Kookhulp ook heeft, met of zonder Home Assistant, kiest “Recepten importeren” en dat bestand. Producten, sauzen en recepten die erin zitten gaan mee. Wat er onder dezelfde naam al is, blijft zoals het is.
- Een recept neem je over van een website met “Recept van website”: plak de link, kijk het na en sla het op. Waar de app niet zeker van is, staat “controleren” bij. Laat een site dat niet toe, dan plak je de tekst van de pagina.
- Kruiden meet je in een recept met tl of el en koop je in grammen. De app rekent dat om met het gewicht van een theelepel, dat je per product kunt aanpassen.
- Een product kan “altijd in huis” zijn, zoals water. Het komt dan niet op de boodschappenlijst en ontbreekt nooit.
- In de planning kies je per dag wat jullie eten, met een recept of alleen een naam. “Lijst maken” zet wat daarvoor nodig is op de boodschappenlijst, samen met wat jullie elke week kopen.
- Een product kan maten hebben, zoals 350 g en 600 g. De laatst gekozen maat staat de volgende keer klaar.
- Geef je bij knoflook de maat van een bol de naam “bol”, dan toont de app bollen en tenen.
- Is er volgens de voorraad maar net genoeg van iets dat een schatting is, dan vraagt “Lijst maken” om dat even te controleren. Dat gebeurt tot anderhalf keer zoveel als nodig, en tot twee keer zoveel als een kwart van de open verpakking het verschil kan maken. Bij knoflook is het altijd tot twee keer zoveel. In de planning staat het dan bij de maaltijd.
- Bij Voorraad zie je wat er in de kast, koelkast en vriezer ligt. Je vult het zelf aan, of via “Opruimen” na het boodschappen doen. “Gekookt” boekt de ingrediënten af. Dit kan allemaal ook zonder bereik.
- Met “Scannen” bij Voorraad gebruik je de barcode. “Inboeken” zet het in de voorraad en haalt het van de boodschappenlijst. Lag er al iets van dat product, dan vraagt de app of het die verpakking is, zodat hij niet dubbel telt. “Leeg” boekt een verpakking af, waarna je hem met één tik op de lijst zet. “Controleren” loopt langs wat er volgens de app in de kast, koelkast of vriezer ligt. Daar stel je ook meteen in of het product vanzelf op de lijst komt, bijvoorbeeld als er nog één verpakking over is.
- Een nieuwe barcode koppel je één keer aan een product. De app zoekt de naam en inhoud daarvoor op bij [Open Food Facts](https://world.openfoodfacts.org); alleen de cijfers van de barcode gaan daarheen. Meekijken met de camera kan alleen via `https://`. Anders maak je een foto of typ je de cijfers.
- Bij een barcode bewaart de app ook de voedingswaarde en allergenen uit Open Food Facts. Je ziet ze bij Voorraad en bij het product. “Gegevens ophalen” laat zien wat er anders is, en je vinkt aan wat je overneemt. Vrijwilligers vullen die gegevens in, dus kijk bij een allergie altijd op de verpakking.
- Staat een product voor meer soorten, zoals pasta voor penne en spaghetti? Dan onthoudt de app bij de barcode welke soort het is. Bij Voorraad zie je wat er ligt, en bij “Gekookt” kies je welke er gebruikt is. Recepten en de boodschappenlijst gebruiken gewoon “pasta”.
- Restjes en kant-en-klaar eten, zoals soep, noteer je met een naam en een aantal porties. Na het koken kan dat ook via “Gekookt”. De app stelt een datum voor: 2 dagen in de koelkast, 3 maanden in de vriezer.
- Blijft er na een maaltijd een halve prei of een restje room over dat de week erna nergens voor nodig is, dan staat dat bij die maaltijd. Bij “Gekookt” boek je het met één tik mee af.
- Restjes en kant-en-klaar eten kies je bij het inplannen net als een recept. De app houdt de porties daarvoor apart, herinnert aan het ontdooien, en boekt ze af met “Opgegeten”.
- Per product kun je instellen hoeveel dagen het na openen goed blijft. De app onthoudt wanneer een verpakking openging. “Eerst opmaken” bovenaan de voorraad toont wat deze week op moet.
- Bij het inplannen staan bovenaan de recepten waarvoor het meeste al in huis is, met wat er nog ontbreekt. Wat voor een andere geplande maaltijd nodig is, telt niet mee.
- Een maaltijd zonder recept kan losse producten hebben, zoals een rollade en rodekool. Die tellen dan mee voor de voorraad, de boodschappen en het ontdooien.
- “Lijst maken” en de planning houden rekening met de voorraad. Per product stel je in of het vanzelf op de boodschappenlijst komt, bijvoorbeeld als de laatste verpakking opengaat.
- Staat een maaltijd al op de lijst, maar mist er nog iets dat er niet op staat? Dan zet je dat er met een knop in de planning alsnog op.
- Een open verpakking in de vriezer gaat op vóór een nieuwe uit de kast.
- Moet er iets uit de vriezer voor een geplande maaltijd, dan krijgen de telefoons op tijd een melding met de knop “Ligt eruit”.
- Een product kan andere namen hebben (uien is ook ui) en vervangers (rode ui mag in plaats van ui).
- Iedereen logt in met het eigen Home Assistant-account.

## Installeren

Nodig: Home Assistant 2026.10 of nieuwer. Maak eerst een back-up.

1. Voeg deze repository in de Marketplace (HACS) toe als aangepaste repository, type **Integratie**, en download Kookhulp.
2. Herstart Home Assistant.
3. Ga naar **Instellingen → Apparaten & diensten → Integratie toevoegen** en kies **Kookhulp**.

Kookhulp staat daarna in het zijmenu, ook in de companion app. Die ingang heeft verbinding nodig.

## Ontdooimeldingen

De meldingen komen via de companion app van Home Assistant, standaard om 20:00 uur en, als niemand bevestigt, nog eens om 22:00 uur. Ligt het er dan nog niet uit, dan komt er ook een op het laatste moment zelf, zoals 10:00 uur. Valt dat ’s nachts, dan komt die om 7:00 uur. Alle telefoons met de companion app krijgen ze. Kies andere telefoons of tijden, en hoe laat jullie eten, bij **Instellingen → Apparaten & diensten → Kookhulp → Configureren**. Hoe lang iets moet ontdooien, stel je per product in; tot die tijd rekent Kookhulp met 24 uur.

## Bijwerken

Download de nieuwe versie in de Marketplace en herstart Home Assistant. Een nieuwere versie kan de database aanpassen; een oudere versie van Kookhulp opent die daarna niet meer. Maak daarom eerst een back-up. De app op de telefoon werkt zichzelf bij zodra hij met verbinding wordt geopend.

## Op het startscherm van een Android-telefoon

Alleen dit pictogram opent ook zonder bereik.

1. Open in Chrome `https://<jouw externe adres>/kookhulp-app/`. Gebruik het adres dat met `https://` begint, bijvoorbeeld dat van Home Assistant Cloud. Via `http://` staat Android offline openen niet toe.
2. Log in met je eigen account.
3. Kies in het menu van Chrome **Toevoegen aan startscherm** en dan **Installeren**.

Controle: zet de telefoon in vliegtuigstand, sluit de app en open hem opnieuw. De lijst moet er dan staan.

## Zonder Home Assistant, op één Android-telefoon

Er is ook een losse app. Die werkt zonder Home Assistant of account, en deelt niets met andere telefoons. Internet is alleen nodig om een recept van een website over te nemen en om een nieuwe barcode op te zoeken. Hij heeft dezelfde schermen en geeft zelf de ontdooimeldingen. Hoe laat je eet en wanneer de meldingen komen, stel je in met de knop rechtsboven. Nodig is Android 8 of nieuwer op een telefoon met 64 bits.

De app staat niet in de Play Store; je installeert een APK-bestand. Een nieuwere versie installeer je eroverheen, en de gegevens blijven dan staan. Verwijder je de app, dan zijn de gegevens weg. Maak daarom af en toe een back-up, bij de instellingen. Daarmee zet je alles ook over op een andere telefoon.

## Gegevens

Alles staat in `kookhulp/kookhulp.db` in de configuratiemap van Home Assistant en gaat mee in back-ups daarvan. Vlak voor elke back-up maakt Kookhulp een kopie, `kookhulp-backup.db`. Is de database beschadigd, dan gaat Kookhulp bij het starten verder met die kopie. De gegevens blijven staan als je de integratie verwijdert.

## Ontwikkelen

| Map | Inhoud |
| --- | --- |
| `custom_components/kookhulp` | De integratie: database, websocket-opdrachten en de gebouwde app |
| `frontend` | De broncode van de app (TypeScript, React) |
| `tests` | Tests van de integratie en van het deel in Python van de losse app |
| `android` | De losse app; `shared-modules.txt` noemt de bestanden van de integratie die erin gaan |

```sh
# Integratie (Python 3.14)
pip install -r requirements-dev.txt
pytest

# App; de build komt in custom_components/kookhulp/app en hoort bij de commit
cd frontend
npm ci
npm test
npm run build

# Losse app; nodig zijn Python 3.14, Java 17 en de Android SDK
npm run build:android
cd ../android
sh test-python.sh
./gradlew assembleDebug
```

De APK die GitHub bouwt is niet ondertekend. Onderteken die altijd met dezelfde sleutel, anders kan een telefoon hem niet bijwerken. De sleutel hoort niet in deze repository.
