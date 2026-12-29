---
title: 'Jeden trening, dwa zapisy: jak Trener JustDev rozpoznaje duplikaty'
description: 'Ten sam trening na basenie zapisał się dwa razy. Skąd biorą się duplikaty, jak rozpoznaje je Trener JustDev i dlaczego niczego nie kasujemy.'
date: 2026-12-29
translationKey: duplicate-workouts
---

24 sierpnia byłem rano na basenie. Zrobiłem jeden trening, a w aplikacji zobaczyłem dwa: 1400 m w 31 min 33 s i 1675 m w 42 min 2 s, oba ze startem w tej samej sekundzie. Ta aplikacja to [Trener JustDev](https://trener.justdev.pl/), nasz produkt dla osób, które biegają, jeżdżą na rowerze lub pływają.

Dwa tygodnie wcześniej znalazłem na liście co najmniej 10 takich par z okresu od 22 lipca do 3 sierpnia. Uznałem je za jednorazowy problem źródła i odłożyłem do backlogu.

## Co psuje podwójny zapis

Z treningów aplikacja liczy obciążenie, a z niego formę, czyli różnicę między kondycją a zmęczeniem. Według symulacji na moich danych tamte pary zawyżały obciążenie o 67%, a forma w najgorszym dniu wynosiła −33 zamiast −18, więc wyglądałem na przetrenowanego. Plan traktował też drugi zapis jako niezaplanowany trening.

## Skąd się biorą duplikaty

<div class="table-scroll" role="region" aria-label="Przyczyny duplikatów" tabindex="0">

| Przyczyna | Start | Typ | Czas i dystans | Który zapis zostaje |
|---|---|---|---|---|
| Poprawiony trening | ten sam | ten sam | mogą się różnić | utworzony później u źródła |
| Ten sam plik dwiema drogami | ten sam | bywa różny | zwykle zgodne | z większą ilością danych |
| Dwa urządzenia (brak w moich danych) | różny | może się różnić | podobne | z jednego źródła: późniejszy, z dwóch: z większą ilością danych |

</div>

**Poprawiony trening.** Zegarek liczy długości basenu z ruchu ręki, więc treningi z deską poprawiam ręcznie. Po poprawce w Intervals.icu, skąd Trener pobiera aktywności, obok starego zapisu pojawiał się nowy, z innym identyfikatorem. Trener sprawdzał tylko identyfikator, więc przepuszczał oba.

**Dwie drogi.** Aplikacja zegarka przekazuje plik do Intervals.icu, Stravy i Zdrowia w telefonie. Od listopada 2023 do października 2026 w Zdrowiu zebrało się 1325 treningów, a w Intervals.icu 690, bo do telefonu większość zapisywały dwie aplikacje. Kopie różnią się kompletnością i typem: trening siłowy przychodził raz jako siła, a raz jako „inne”.

**Dwa urządzenia**, na przykład licznik Garmin Edge i zegarek Fenix, tworzą dwa osobne nagrania. Ten wiersz tabeli to przewidywania.

## Jak rozpoznać parę

Najpierw chciałem porównywać dyscyplinę i start z tolerancją kilku minut. Pod koniec sierpnia sprawdziłem to na swoich 661 treningach. Duplikaty usunąłem wcześniej w Intervals.icu, więc każda znaleziona para byłaby fałszywa.

W lipcu 2025 zapisałem 4 minuty jazdy na rowerze, a 350 sekund po jej starcie zacząłem właściwy trening. Tolerancja 5 minut rozdziela te zapisy, a 6 minut już je łączy. Takich bliskich par było 25 i w każdej drugi trening zaczynał się po zakończeniu pierwszego. Duplikaty nachodzą na siebie w czasie, więc porównuję całe przedziały:

```kotlin
val overlap = min(a.end, b.end) - max(a.start, b.start)
val sameSession = a.type == b.type &&
    overlap > 0 &&
    overlap >= 0.5 * max(a.duration, b.duration)
```

Próg liczę od dłuższego zapisu, stąd `max`. Przy krótszym ucięty zapis z 5 minut pasowałby w całości do 40-minutowego biegu i mógłby go zastąpić, co wyszło dopiero w review.

`type` to surowy typ ze źródła, a dyscyplina to szersza grupa, do której go mapujemy. „Inne” mieści wędrówkę, spacer i kajak, więc porównanie dyscyplin mogłoby połączyć różne sporty.

Między źródłami surowe typy się nie zgadzają, dlatego druga reguła porównuje dyscypliny, start (±10 minut) oraz czas albo dystans (±10%). Gdy starty dzieli najwyżej minuta, nie sprawdza czasu ani dystansu, a siłę i „inne” traktuje jak jedną dyscyplinę. Poza tą minutą siła i spacer pozostają osobno, czego samo dodanie mapowania do pierwszej reguły by nie zapewniło.

Wyjątek dla minuty dodałem po teście na danych ze Zdrowia i Intervals.icu. Za ten sam trening uznałem zapisy ze startem w odstępie do 2 minut. Reguła znalazła 1124 pary, przeoczyła 174, a błędnie nie połączyła żadnej. Przy tolerancji startu od 2 do 15 minut oraz czasu i dystansu od 5 do 50% przeoczeń było od 162 do 184, nadal bez fałszywych par.

Wśród przeoczeń 144 to siła zapisana jako „inne”, a 15 to niezgodny czas i dystans. Oba przypadki rozwiązał wyjątek. Zostało 15, w tym 8 stref zmian w triathlonie, których nie należy łączyć. Tolerancja 10 minut pochodzi ze specyfikacji sprzed testu i na moich danych nic nie daje, może się przydać przy dwóch urządzeniach.

## Który zapis zostaje

**Niczego nie kasujemy, tylko oznaczamy kopię.** Treningu, który zniknął, nikt nie zauważy. Oznaczenie cofa przycisk „To nie duplikat”, a aplikacja pamięta tę decyzję.

Po poprawce liczy się zapis, który później powstał u źródła. Długość nie wystarcza, bo poprawka może też skrócić trening. Kolejność dotarcia do aplikacji myli: zapis potrafi zniknąć z listy i wrócić jako nowy, przez co w pierwszej wersji stary mógł wygrać z poprawionym. Gdy dat nie da się porównać, niczego nie oznaczamy.

Między źródłami wygrywa bogatszy zapis. Sprawdzamy kolejno wykres tętna, moc, średnie tętno i dystans, a brakujące pola uzupełniamy z kopii.

## Co tylko wygląda na duplikat

**Triathlon.** Jeden plik z zegarka daje pięć zapisów: pływanie, rower, bieg i dwie strefy zmian. Parowanie po identyfikatorze pliku zwinęłoby cały wyścig w jeden trening.

**Zatrzymany zegarek.** Po ponownym włączeniu powstają dwie części jednej sesji, które scala się ręcznie.

## Ograniczenia

- Próg 50% dobrałem na oko. Miałem dwie potwierdzone pary, z pokryciem 75% i około 100%. Poprawka skracająca trening o ponad połowę przejdzie niezauważona.
- Nie mam danych z dwóch urządzeń naraz.
- Reguła dla poprawek nie przegląda starej historii. Ta dla dwóch źródeł obejmuje całą.

## Wnioski

1. Unikalny identyfikator nie wykryje dwóch rekordów o tym samym zdarzeniu.
2. Przed strojeniem progów warto sprawdzić, dlaczego reguła przeocza pary. U mnie winne było głównie mapowanie jednego typu.
3. Oznaczenie duplikatu powinno być odwracalne, a jego cofnięcie zapamiętane.

Jeśli masz parę treningów, której te reguły nie złapią, napisz do mnie. Dodam ją do testów.
