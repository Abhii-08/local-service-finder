# Local Service Finder

A home-services directory for Greater Noida with a full-screen photographic hero and a matching admin panel. Search by service and locality, compare prices and working hours, save providers, and track visit requests by reference number.

The directory starts with 12 sample providers. The admin panel can add listings, manage service requests and show customer sign-ins.

## Run locally on Windows

1. Open the project folder in VS Code.
2. Install Node.js 24 or newer. In the VS Code terminal, run:

   ```powershell
   npm.cmd start
   ```

3. Ctrl-click the website, customer login or admin link printed in the terminal. With the default port, they are:

   - Website: [http://127.0.0.1:3000/](http://127.0.0.1:3000/)
   - Customer login: [http://127.0.0.1:3000/login](http://127.0.0.1:3000/login)
   - Admin login: [http://127.0.0.1:3000/admin](http://127.0.0.1:3000/admin)

Keep the terminal running while testing. Press Ctrl+C to stop. If it asks to terminate the batch job, enter Y. You can also double-click `start-windows.bat`.

The layout adapts to phones, tablets and desktops. On narrow screens, open the menu to find navigation links, swipe through dates in the booking form, and use the buttons inside each admin card to manage listings and requests.

### Try the full booking and login flow

- **Customer login.** Create an account with test details, sign out, then sign back in. Signing in or creating an account from the menu returns you to the homepage. If you opened sign-in through **Request a visit**, the website reopens that provider’s booking form. Your name and mobile number are prefilled on the booking form. The navigation shows your name and first initial after login.
- **Booking.** You can browse the directory as a guest. Open a provider profile and choose **Request a visit**, then sign in or create an account if prompted. Pick a working date and an available hourly time in IST, enter the location and optionally describe the job, then submit. Keep the tracking reference.
- **Admin login.** Use the password printed on the first successful startup. Find it on later runs in `_app/.data/admin-password.txt`. Set `LSF_ADMIN_PASSWORD` (at least 12 characters) before starting to use a different password. View the submitted request, update its status, and check that the new status appears through **Track a request**.
- **Call and WhatsApp.** Sample providers have no assigned numbers. WhatsApp opens a draft without selecting a recipient. To enable the dialer and address the WhatsApp draft on your PC, run the following in PowerShell, replacing the placeholder with your own number for testing:

   ```powershell
   $env:LSF_TEST_PHONE = "YOUR_10_DIGIT_NUMBER"
   npm.cmd start
   ```

Use the same local hostname throughout a test so your browser keeps the same sign-in session. Local accounts and requests persist in `_app/.data/local.sqlite`. Restarting the server clears active login sessions.

### Admin dashboard

- **Providers** lists the starter providers and new listings. Select **Add provider** to create a visible listing with its category, locality, price and hours (IST). Use **Hide** or **Show** to change visibility. Use **Delete** to permanently remove a listing after confirmation. Existing service requests stay in the request list.
- In **Providers**, select **Provider applications** beside **Add provider** to see forms submitted through **Become a provider** on the website. Review each application and choose **Accept and publish** or **Delete**. Accepting adds the listing to the directory. The contact number is only shown to admins during review.
- **Service requests** lets you update statuses or permanently delete selected requests after confirmation. Their tracking references expire on deletion.
- **Customers & sign-ins** shows registered accounts, distinct customers with valid sessions, customers signed in today (IST), and a recent successful sign-in feed. Tracking starts with this version and account creation counts as a sign-in. Deleting an account signs it out and removes its sign-in history. Service requests can be deleted separately.
- **Refresh** reloads the admin data and charts. The local database persists added providers and sign-in history across restarts.

### GitHub Pages version

The [GitHub Pages demo](https://abhii-08.github.io/local-service-finder/) includes responsive search, the booking fields and IST date and time controls. It saves only the demo reference, provider and time in the browser. Customer login, admin login, persistent requests and configured test contact need the Node server.

## Project layout

| Path | Purpose |
| --- | --- |
| `index.html`, `pages/` | Public GitHub Pages frontend and demo interactions |
| `_app/public/` | Owner-only site frontend, admin interface and provider data |
| `_app/worker/handler.js` | Directory, request tracking and admin API |
| `_app/drizzle/` | Database schema migrations |
| `_app/scripts/` | Local preview and Worker build |

Run `npm run build` to generate the Worker under `_app/dist/`. The local Node server provides customer and admin authentication. The owner-hosted Worker setup supplies the `DB` binding and keeps its platform sign-in gate.

The earlier demo is available locally with `npm run start:legacy`. To enable its admin panel, set a private `ADMIN_KEY` in your environment before startup.

## Photography

- Hero, [Anete Lusina](https://www.pexels.com/photo/man-screwing-light-bulb-into-lamp-4792521/)
- Electrical, [ranjeet](https://www.pexels.com/photo/a-man-is-working-on-an-electrical-panel-27928761/)
- Plumbing and appliance repair, [Bulat843](https://www.pexels.com/photo/plumber-repairing-pipe-with-wrench-indoors-32588548/) and [appliance photo](https://www.pexels.com/photo/technician-repairing-appliance-in-workshop-32588545/)
- Tutoring, [Ketut Subiyanto](https://www.pexels.com/photo/young-indian-female-student-during-individual-tutoring-lesson-at-home-4308096/)

Developed by Abhishek.
