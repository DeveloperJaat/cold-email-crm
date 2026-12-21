# Warmup CRM

A secure CRM for planning and monitoring cold-email operations. Email sending is performed only in GoHighLevel; this application never sends email.

## Setup

1. Copy `.env.example` to `.env.local`.
2. Add the Firebase web configuration values for an existing Firebase project.
3. Enable Google Authentication in Firebase Authentication.
4. Create the Firestore database.
5. Deploy `firestore.rules` so only authenticated users can read or write data:
   `firebase deploy --only firestore:rules`
6. Run `npm install`, then `npm run dev`.
