#!/usr/bin/env bash
# Turns off what the tests do not use in a simulator, before its first start: scripts/quiet.sh UDID
# Widgets, Siri, health, news and the like take all of a small Mac for ten minutes, and the first call about notices waited for them.
# Not gamed: Xcode asks for it each time it opens the app, and without an answer waits ten seconds.
# launchd reads this file when the simulator starts. One `launchctl disable` after the start can take minutes instead.
set -euo pipefail
dir=/private/var/tmp/com.apple.CoreSimulator.SimDevice.${1:?the UDID of a simulator}
off=(
  assistant_cdmd assistant_service assistantd AutoFillSuggestions biomed biomesyncd callintelligenced chronod corespotlightservice
  finhealthd fitnesscoachingd fitnessintelligenced healthappd healthcontentd healthd healtheventsd healthrecordsd hybridsearchd
  intelligencecontextd intelligenceflowd intelligenceplatformd intelligencetasksd knowledgeconstructiond mediaanalysisd
  mediaanalysisd.service newsd parsec-fbf parsecd photoanalysisd proactiveeventtrackerd ScreenTimeAgent ScreenTimeSettingsAgent searchd
  siri.acousticsignature siri.context.service siriactionsd siriinferenced siriknowledged sirittsd spotlightknowledged
  spotlightknowledged.updater suggestd tipsd weatherd
)
mkdir -p "$dir"
{
  echo '<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict>'
  printf '<key>com.apple.%s</key><true/>\n' "${off[@]}"
  echo '</dict></plist>'
} > "$dir/disabled.plist"
