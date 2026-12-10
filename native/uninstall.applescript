on run
 display dialog "Remove MMG MCP from this Mac? Close After Effects and Premiere Pro first. Pairing settings are retained. To revoke access, disconnect in the panel before uninstalling." buttons {"Cancel", "Uninstall"} default button "Cancel" with icon caution
 if button returned of result is "Uninstall" then
  do shell script "set -e; p='/Library/Application Support/Adobe/CEP/extensions/com.mmg.mcp'; if /usr/bin/pgrep -f '/(Adobe After Effects|Adobe Premiere Pro).*\\.app/Contents/MacOS/' >/dev/null; then echo 'Close Adobe applications first.'; exit 1; fi; if [ -d \"$p\" ]; then /usr/bin/grep -q '\"product\":\"com.mmg.mcp\"' \"$p/mmg-installation.json\"; /bin/rm -rf \"$p\"; fi; /usr/sbin/pkgutil --forget com.mmg.studio.mcp >/dev/null; /bin/rm -rf '/Applications/Uninstall MMG MCP.app'" with administrator privileges
  display dialog "MMG MCP removed. Your pairing settings were retained." buttons {"OK"}
 end if
end run
