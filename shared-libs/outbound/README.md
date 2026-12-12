# WhatsApp Cloud outbound messages

Enable the existing `mark_for_outbound` transition and add a named entry under `outbound` in the instance's app settings. Use a Meta WhatsApp Business phone number ID and store the access token with the database-admin endpoint `PUT /api/v1/credentials/whatsapp-cloud-token` as a `text/plain` body. Reference that credential by key in app settings.

The following example sends an approved appointment reminder template for records with WhatsApp opt-in.

```json
{
  "outbound": {
    "appointment_reminder": {
      "relevant_to": "doc.form === 'appointment_reminder' && doc.fields?.whatsapp_opt_in === true",
      "destination": {
        "adapter": "whatsapp-cloud",
        "phone_number_id": "123456789012345",
        "auth": { "type": "bearer", "token_key": "whatsapp-cloud-token" },
        "template": {
          "name": "appointment_reminder",
          "language": "en_US",
          "body_params": ["appointment_date"]
        }
      },
      "mapping": {
        "to": "doc.fields.whatsapp_phone",
        "appointment_date": "doc.fields.appointment_date"
      }
    }
  }
}
```

- Map `to` to an international number that includes the country code. The adapter removes formatting for the Cloud API.
- For free-form text within Meta's customer service window, set `destination.message_type` to `text` and map `body`. Set `preview_url` to `true` to enable link previews. Outside that window, use an approved template.
- Template `header_params`, `body_params`, and `button_params` are ordered arrays. Strings in the destination configuration can refer to top-level mapped fields. Directly mapped parameter arrays contain literal values. URL button parameters start at index zero.
- `api_version` defaults to `v21.0`. Set it to a supported Graph API version for your integration. `base_url` defaults to `https://graph.facebook.com`. For an HTTPS proxy, set `WHATSAPP_CLOUD_TRUSTED_BASE_URL` in Sentinel to the exact proxy base URL including its path, without a trailing slash, then configure the same `base_url`. Other destinations are rejected before credentials are read.
- A message ID confirms acceptance by Meta. Delivery status is outside this outbound adapter.

Only database administrators can change outbound settings or activate delivery. Include consent in `relevant_to`. Sentinel checks that expression again against the current report before retrying. A missing or false rule removes only that WhatsApp entry. A rule that throws leaves the entry pending and logs a generic error. Configure the report update workflow to reflect consent withdrawals before delivery.

## Retry behavior

Sentinel keeps one pending entry per destination on a report. A failed WhatsApp send joins any existing retries.
If another worker updates the queue, Sentinel rereads it and retries the queue write up to three times without
repeating the provider request.

After a successful retry, Sentinel saves the completion record before removing the WhatsApp entry. If queue
cleanup fails, the saved record suppresses another send of the same payload on the next scheduled attempt.
If the completion record itself cannot be saved, the entry stays pending. A provider timeout or a lost
completion record can result in a duplicate message.
