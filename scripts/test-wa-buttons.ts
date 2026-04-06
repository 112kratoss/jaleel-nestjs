import { config } from 'dotenv';
import axios from 'axios';

config();

async function testWaApi() {
    const token = process.env.WA_AUTH_TOKEN;
    const apiUrl = process.env.WA_API_URL || 'https://wa-api.cloud/api/v1/messages';

    if (!token) {
        console.error("No WA_AUTH_TOKEN found in .env");
        return;
    }

    // Exact string from logs
    const summary = `Please review your order:
🛒 *Jackfruit (2 KG)* - AED 10.00

Total Items: 1
Estimated Total: AED 10.00

Respond with "yes" to confirm or "cancel" to restart.`;

    console.log(`Summary length: ${summary.length}`);

    const payload = {
        to: "971551234567",
        type: 'interactive',
        interactive: {
            type: 'button',
            body: {
                text: summary,
            },
            action: {
                buttons: [
                    { type: 'reply', reply: { id: 'confirm', title: 'Confirm' } },
                    { type: 'reply', reply: { id: 'cancel', title: 'Cancel' } },
                    { type: 'reply', reply: { id: 'add_more', title: 'Add more' } },
                ],
            },
        },
    };

    console.log("Sending payload...");
    try {
        const res = await axios.post(apiUrl, payload, {
            headers: {
                'Authorization': token,
                'Content-Type': 'application/json'
            }
        });
        console.log("Success!", res.status);
        console.log(res.data);
    } catch (err: any) {
        console.error("Error Status:", err.response?.status);
        console.error("Error Data:", JSON.stringify(err.response?.data, null, 2));
    }
}

testWaApi();
