#!/bin/sh
cd "$(dirname "$0")" || exit 1
python3 install.py --interactive
rc=$?
if [ "$rc" != 0 ]; then
    echo "Setup failed. Check the error above. Press Enter to close."
    read -r ignored
fi
exit "$rc"
