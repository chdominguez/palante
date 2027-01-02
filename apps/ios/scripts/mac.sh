#!/usr/bin/env bash
# Builds and tests the app on a Mac over SSH.
#   scripts/mac.sh test [xcodebuild args...]   unit and interface tests in a simulator of its own; logs and pictures in build/out
#   scripts/mac.sh demo                        the app against real servers with made-up agents, run here and reached through a tunnel
#   scripts/mac.sh perf [xcodebuild args...]   what the app costs, in build/out/metrics.json and test.log: compare two builds made the same way
#   scripts/mac.sh ipa                         unsigned device build of the release tag at HEAD: build/out/Deck.ipa
# Settings, from the environment or ~/.config/yolook/mac.conf (KEY=value lines):
#   MAC_HOST    SSH name of the Mac
#   MAC_DIR     work folder there (default Builds/deck-ios)
#   MAC_LOCK    folder that marks the Mac as busy, if others build on it too (default Builds/.deck-lock)
#   MAC_TURN    command that waits for a turn on the Mac and then runs the one it is given, if a queue shares it out (default none).
#               The turn has to use another lock than MAC_LOCK, or this waits for itself
#   MAC_AGAIN   yes: what fails in `test` runs once more, alone, and only what fails twice is red (default no)
#   MAC_SIM     simulator to test in (default iPhone-17), like iPad-Pro-11-inch-M5-12GB
#   REPO_URL    what the steps to connect tell people to clone (default: origin)
#   XCODEGEN    path of XcodeGen there (default xcodegen)
set -euo pipefail
cd "$(dirname "$0")/.."
dir=${XDG_CONFIG_HOME:-$HOME/.config} conf=$dir/yolook/mac.conf
# The name the project had.
[ -f "$conf" ] || [ ! -f "$dir/palante/mac.conf" ] || conf=$dir/palante/mac.conf
# What the environment says wins over the file.
if [ -f "$conf" ]; then while IFS='=' read -r key value; do [[ $key =~ ^(MAC_[A-Z]+|REPO_URL|XCODEGEN)$ ]] && [ -z "${!key:-}" ] && export "$key=$value"; done < "$conf"; fi
: "${MAC_HOST:?set MAC_HOST to the SSH name of a Mac, in the environment or in $conf}"
DIR=${MAC_DIR:-Builds/deck-ios} LOCK=${MAC_LOCK:-Builds/.deck-lock} GEN=${XCODEGEN:-xcodegen} SIM=${MAC_SIM:-iPhone-17}
what=${1:?test, demo, perf or ipa}; shift
# As people clone it: over https, and never with the token an address may carry.
REPO_URL=${REPO_URL:-$(git remote get-url origin 2>/dev/null | sed -E 's#^(ssh://)?git@([^:/]+)[:/]#https://\2/#; s#//[^/@]*@#//#; s#\.git$##' || true)}

short=0.0.0 build=1 version=dev
if [ "$what" = ipa ]; then
  version=$(git describe --tags --exact-match --match 'v20*' HEAD | sed 's/^v//') || { echo "mac: HEAD has no release tag, see scripts/release.sh" >&2; exit 1; }
  [ -z "$(git status --porcelain . ../../name.xcconfig)" ] || { echo "mac: there are changes without a commit" >&2; exit 1; }
  IFS=. read -r y m d n <<< "$version"
  # iOS takes three numbers and a build number that only goes up: 2026.1.5 and 2026010502 for 2026.01.05.2.
  short="$y.$((10#$m)).$((10#$d))" build=$(printf '%s%s%s%02d' "$y" "$m" "$d" "$n")
fi

# exec: a signal has to reach the command that waits, so it gives up the turn.
if [ -n "${MAC_TURN:-}" ] && [ -z "${MAC_TURN_TAKEN:-}" ]; then export MAC_TURN_TAKEN=1; exec $MAC_TURN "$PWD/scripts/mac.sh" "$what" "$@"; fi

# A lock untouched for an hour was left behind.
until ssh -n -o ConnectTimeout=10 "$MAC_HOST" "mkdir -p Builds; find $LOCK -maxdepth 0 -mmin +60 -exec rmdir {} \; 2>/dev/null; mkdir $LOCK" 2>/dev/null; do
  echo "mac: busy, waiting"; sleep 15
done
# Cut short, it also ends what is running there, or the lock would open with a build still going.
trap 'exit 130' INT TERM
trap '[ -z "${there:-}" ] || ssh -n "$MAC_HOST" "kill -- -\$(cat $DIR/group)" 2>/dev/null || true; ssh -n "$MAC_HOST" "rmdir $LOCK" 2>/dev/null || true; [ -z "${demos:-}" ] || kill $demos 2>/dev/null || true; rm -rf "${keys:-}"' EXIT
ssh -n "$MAC_HOST" "mkdir -p $DIR/apps/ios"
rsync -az ../../name.xcconfig "$MAC_HOST:$DIR/"
rsync -az --delete --exclude /build --exclude /Deck.xcodeproj ./ "$MAC_HOST:$DIR/apps/ios/"
rm -rf build/out && mkdir -p build/out

tunnel=()
if [ "$what" = demo ] || [ "$what" = perf ]; then
  # One as behind Tailscale, and one that asks for an account, which needs https.
  keys=$(mktemp -d)
  openssl req -x509 -newkey rsa:2048 -nodes -days 7 -subj /CN=localhost -addext subjectAltName=DNS:localhost -addext extendedKeyUsage=serverAuth \
    -keyout "$keys/key.pem" -out "$keys/cert.pem" 2>/dev/null
  # What its microphone hears, for the test that answers by voice.
  [ "$what" != demo ] || export SAYS="the second one"
  WORK=none PORT=4190 node ../../test/demo.ts > build/out/demo.log & demos=$!
  WORK=none PORT=4191 SIGN_IN=1 ORIGIN=https://localhost:4443 TLS="$keys" node ../../test/demo.ts > build/out/demo-sign-in.log & demos="$demos $!"
  ssh -n "$MAC_HOST" "mkdir -p $DIR/apps/ios/build"
  rsync -a "$keys/cert.pem" "$MAC_HOST:$DIR/apps/ios/build/demo.pem"
  tunnel=(-o ExitOnForwardFailure=yes -R 4190:127.0.0.1:4190 -R 4443:127.0.0.1:4443)
fi

code=0
there=yes
ssh "${tunnel[@]}" "$MAC_HOST" caffeinate -i bash -s -- "$DIR" "$GEN" "$what" "$short" "$build" "$version" "$SIM" "${REPO_URL:-none}" "${MAC_AGAIN:-no}" "$@" <<'REMOTE' &
set -euo pipefail
ps -o pgid= $$ | tr -d ' ' > "$HOME/$1/group"
dir=$1 gen=$2 what=$3 short=$4 build=$5 version=$6 sim=$7 repo=${8#none} again=$9; shift 9
cd "$HOME/$dir/apps/ios"
# Nothing big stays behind: a used simulator alone takes 6 GB.
trap 'rm -rf build/dd' EXIT
rm -rf build/out && mkdir -p build/out
"${gen/#\~/$HOME}" generate --quiet
fail() { { grep -E '(error|warning): |^error:' "$1" | grep -v 'appintentsmetadata' | sort -u | head -40 || true; } >&2; tail -5 "$1" >&2; exit 1; }
if [ "$what" = ipa ]; then
  xcodebuild build -project Deck.xcodeproj -scheme Deck -configuration Release -destination 'generic/platform=iOS' -derivedDataPath build/dd \
    DEPLOYMENT_POSTPROCESSING=YES STRIP_STYLE=debugging STRIP_SWIFT_SYMBOLS=NO CODE_SIGNING_ALLOWED=NO MARKETING_VERSION="$short" CURRENT_PROJECT_VERSION="$build" APP_VERSION="$version" REPO_URL="$repo" > build/out/build.log 2>&1 || fail build/out/build.log
  mkdir build/out/Payload && cp -R build/dd/Build/Products/Release-iphoneos/Deck.app build/out/Payload/
  # The names of the functions stay, for the reports of a crash, and where it was built does not.
  if grep -rlF "$HOME/" build/out/Payload >&2; then echo "mac: these have folders of this Mac inside" >&2; exit 1; fi
  cd build/out && zip -qry Deck.ipa Payload && rm -rf Payload
  exit
fi
xcodebuild build-for-testing -project Deck.xcodeproj -scheme Deck -destination 'generic/platform=iOS Simulator' -derivedDataPath build/dd \
  ARCHS=arm64 CODE_SIGN_IDENTITY=- REPO_URL="$repo" > build/out/build.log 2>&1 || fail build/out/build.log
echo "mac: built after $SECONDS s"
# Not the ones made for a single device, like iOS-27-2-iPhone19-4.
runtime=$(xcrun simctl list runtimes | sed -n 's/.*\(com.apple.CoreSimulator.SimRuntime.iOS-[0-9-]*[0-9]\) *$/\1/p' | tail -1)
# The first start of a simulator moves its data for minutes and takes all of a small Mac. One that did it stays, off, and each run
# gets a copy of it, as clean as a new one.
base="deck-base-$sim-${runtime##*.}"
device() { xcrun simctl list devices available | sed -n "s/^ *$1 (\([0-9A-F-]*\)).*/\1/p" | head -1; }
first=$(device "$base")
if [ -z "$first" ]; then
  # The one of an older iOS, or one that was cut short.
  for old in $(xcrun simctl list devices | sed -E -n "s/^ *deck-(base-$sim-iOS-[0-9-]*|making) \(([0-9A-F-]*)\).*/\2/p"); do xcrun simctl delete "$old"; done
  first=$(xcrun simctl create "deck-making" "com.apple.CoreSimulator.SimDeviceType.$sim" "$runtime")
  trap 'xcrun simctl shutdown "$first" 2>/dev/null || true; xcrun simctl delete "$first" || true; rm -rf build/dd' EXIT
  scripts/quiet.sh "$first"
  xcrun simctl bootstatus "$first" -b > /dev/null 2>&1
  xcrun simctl shutdown "$first"
  # Its name only when it is whole.
  xcrun simctl rename "$first" "$base"
  trap 'rm -rf build/dd' EXIT
fi
old=$(device "deck-tests-$sim"); [ -z "$old" ] || xcrun simctl delete "$old"
udid=$(xcrun simctl clone "$first" "deck-tests-$sim")
trap 'xcrun simctl shutdown "$udid" 2>/dev/null || true; xcrun simctl delete "$udid" || true; rm -rf build/dd' EXIT
scripts/quiet.sh "$udid"
xcrun simctl bootstatus "$udid" -b > /dev/null 2>&1
echo "mac: simulator ready after $SECONDS s"
xcrun simctl status_bar "$udid" override --time 9:41 --batteryState charged --batteryLevel 100 --wifiBars 3 --cellularBars 4 2>/dev/null || true
if [ "$what" = perf ]; then
  export TEST_RUNNER_DEMO=http://localhost:4190 TEST_RUNNER_PERFORMANCE=1
  [ $# -gt 0 ] || set -- -only-testing:UITests/PerformanceTests
fi
if [ "$what" = demo ]; then
  xcrun simctl keychain "$udid" add-root-cert build/demo.pem
  export TEST_RUNNER_DEMO=http://localhost:4190 TEST_RUNNER_DEMO_SIGN_IN=https://localhost:4443
  set -- -only-testing:UITests/ServerUITests "$@"
fi
run() {
  local out=$1; shift
  xcodebuild test-without-building -project Deck.xcodeproj -scheme Deck -derivedDataPath build/dd -destination "id=$udid" -parallel-testing-enabled NO \
    -resultBundlePath "build/out/$out.xcresult" "$@" > "build/out/$([ "$out" = result ] && echo test || echo "$out").log" 2>&1
}
code=0
run result "$@" || code=$?
echo "mac: $(xcrun xcresulttool get test-results summary --path build/out/result.xcresult | jq .passedTests) tests passed after $SECONDS s"
if [ "$code" != 0 ] && [ "$what" = test ] && [ "$again" = yes ]; then
  tests=()
  while read -r test; do tests+=("$test"); done < <(scripts/again.sh build/out/result.xcresult build/out/test.log)
  [ ${#tests[@]} -gt 0 ] || tests=("$@")
  echo "mac: failed once, runs again: ${tests[*]-all}"
  code=0
  run again ${tests[@]+"${tests[@]}"} || code=$?
  echo "mac: $(xcrun xcresulttool get test-results summary --path build/out/again.xcresult | jq .passedTests) tests passed the second time after $SECONDS s"
fi
[ "$what" != perf ] || { xcrun xcresulttool get test-results metrics --path build/out/result.xcresult > build/out/metrics.json || true; grep 'traffic in' build/out/test.log || true; }
xcrun xcresulttool export attachments --path build/out/result.xcresult --output-path build/out/shots > /dev/null 2>&1 || true
grep -E "✘|^/.*error:|\*\* TEST|Test Case.*(failed|passed)|Test run with" build/out/test.log | sort -u | tail -60
exit $code
REMOTE
# In the background, because a signal waits for what is in front.
wait $! || code=$?
there=
rsync -az --exclude '*.xcresult' "$MAC_HOST:$DIR/apps/ios/build/out/" build/out/ || true
if [ "$code" = 0 ] && [ "$what" = ipa ]; then echo "mac: build/out/Deck.ipa, $version ($short, build $build)"; fi
exit "$code"
