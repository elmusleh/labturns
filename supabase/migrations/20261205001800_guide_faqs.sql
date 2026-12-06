-- Dynamic FAQ items on /guide, managed in Admin → Settings.
-- Pre-seeded with the 3 default questions.
alter table public.settings
  add column guide_faqs jsonb not null default '[
    {
      "q": "I didn''t get the sign-in email.",
      "a": "It can take a minute or two. Check your Junk / Spam folder first, and ask for a new code after the timer (only the newest email works). If it takes more than a few minutes and still isn''t solved, please contact the coordinator via the Contact page."
    },
    {
      "q": "I need two different hardware types on the same day.",
      "a": "Book one time slot with the first hardware and the next slot with the other, or book one and join an open group of the other as a walk-in."
    },
    {
      "q": "Who can see my booking?",
      "a": "Other students only see how many places are taken. The coordinator sees bookings with email addresses. See the privacy notice for full details."
    }
  ]'::jsonb;
