#!/bin/zsh
# Compile MoneyMaker (Debug) et l'installe sur l'iPhone 16 Pro Max.
#   zsh app/iphone.sh            compile + installe + ouvre
#   zsh app/iphone.sh --build    compile seulement (iPhone absent)
# Journal complet : ~/Library/Logs/moneymaker/build.log
set -o pipefail
cd "${0:A:h}"
UDID=00008140-000E40A8226A801C
DD="$HOME/Library/Developer/Xcode/DerivedData/moneymaker-app"
LOG="$HOME/Library/Logs/moneymaker/build.log"
mkdir -p "${LOG:h}"

if pgrep -x xcodebuild >/dev/null; then echo "Un autre build tourne : attends qu'il finisse."; ps -Ao pid,etime,command | grep '[x]codebuild ' | cut -c1-160; exit 2; fi
FREE=$(df -g /System/Volumes/Data | awk 'NR==2{print $4}')
(( FREE < 15 )) && { echo "Seulement ${FREE} Go libres (15 requis) : nettoie d'abord."; exit 3; }

# Projet Xcode regénéré seulement si la liste des fichiers ou project.yml a changé
# (le regénérer à chaque fois relance une planification complète).
SIG="$DD/moneymaker-sources.sig"
NOW=$( { cat project.yml; /usr/bin/find MoneyMakerApp Shared Widgets Notifications WidgetShots UITests -type f ! -path '*.xcassets/*' ! -name .DS_Store | sort; } | shasum | cut -d' ' -f1)
if [[ ! -f "$SIG" || "$(cat "$SIG")" != "$NOW" ]]; then
  echo "Liste des fichiers changée : projet Xcode regénéré."
  xcodegen generate --quiet || exit 4
  mkdir -p "$DD"; echo "$NOW" > "$SIG"
fi

OPTS=(-project MoneyMakerApp.xcodeproj -scheme MoneyMaker -configuration Debug
  -destination generic/platform=iOS -derivedDataPath "$DD" -jobs 4
  -disableAutomaticPackageResolution -skipPackageUpdates -skipPackagePluginValidation -skipMacroValidation
  -showBuildTimingSummary)
T=$SECONDS
xcodebuild "${OPTS[@]}" build > "$LOG" 2>&1
RC=$?
grep -E "error:|BUILD (SUCCEEDED|FAILED)" "$LOG" | sort -u | head -20
echo "Compilation : $((SECONDS-T)) s"
(( RC )) && { echo "Journal : $LOG"; exit $RC; }
[[ "$1" == --build ]] && exit 0

APP="$DD/Build/Products/Debug-iphoneos/MoneyMaker.app"
T=$SECONDS
if ! xcrun devicectl device install app --device $UDID "$APP" --timeout 120 >> "$LOG" 2>&1; then
  tail -8 "$LOG"; echo "Installation impossible : iPhone 16 Pro Max verrouillé, éteint ou hors réseau ?"; exit 5
fi
echo "Installation : $((SECONDS-T)) s"
xcrun devicectl device process launch --terminate-existing --device $UDID io.moneymaker.app --timeout 30 >> "$LOG" 2>&1 \
  && echo "App ouverte sur l'iPhone." || echo "Installée (iPhone verrouillé : ouvre l'app à la main)."
