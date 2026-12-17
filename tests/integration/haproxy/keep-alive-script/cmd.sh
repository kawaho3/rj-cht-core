#!/bin/sh

set -e

data='{"user":"'$USER'","password":"'$PASSWORD'"}'

curl --silent --show-error --dump-header - --output /dev/null 'http://api:5988/medic/login' -d "$data" -H 'Content-Type:application/json'

