#!/bin/bash
# Reads reader error-log lines from reader_watchdog.sh and restarts the reader on a dongle fault.
while read -r thisinput
do
	if [[ $thisinput == *"cb transfer status"* ]]; then
		start_time="$(date -u +%s)"
		echo "$(date '+%F %T') Pager Fault Detected. Watchdog is restarting process"
		sudo pm2 restart reader
		end_time="$(date -u +%s)"
		elapsed="$((end_time - start_time))"
		echo "$(date '+%F %T') Pager Receiver Restarted after $elapsed seconds"
		sleep 10
	fi
done
