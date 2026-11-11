#!/bin/bash
echo Pager Receiver Watchdog started
pm2 logs --err --lines 1 reader | ./readerWatchdogAction.sh
