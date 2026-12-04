@echo off
setlocal
set ANDROID_HOME=%LOCALAPPDATA%\Android\Sdk
set ANDROID_SDK_ROOT=%ANDROID_HOME%
set GRADLE_USER_HOME=C:\g
set TEMP=C:\t
set TMP=C:\t
if not exist C:\g mkdir C:\g
if not exist C:\t mkdir C:\t
cd /d C:\at\android
echo Building AniTube Personal APK
echo GRADLE_USER_HOME=%GRADLE_USER_HOME%
echo Project=%CD%
call gradlew.bat assembleRelease --no-daemon --gradle-user-home=C:\g --no-build-cache
set ERR=%ERRORLEVEL%
echo.
echo Exit code: %ERR%
if exist app\build\outputs\apk\release\*.apk (
  echo APK:
  dir /s /b app\build\outputs\apk\release\*.apk
  copy /Y app\build\outputs\apk\release\app-release.apk C:\at\anitube-personal-release.apk
  echo Copied to C:\at\anitube-personal-release.apk
)
exit /b %ERR%
endlocal