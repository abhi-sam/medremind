// Text of the notification in each language.
// (Please ask a native speaker to double-check the wording before real use.)
const messages = {
  en: {
    title: 'Medicine reminder',
    body: (name) => `Time to take ${name}`,
    test: 'Test notification: your reminders are working!'
  },
  kn: {
    title: 'ಔಷಧಿ ಜ್ಞಾಪನೆ',
    body: (name) => `${name} ತೆಗೆದುಕೊಳ್ಳುವ ಸಮಯ`,
    test: 'ಪರೀಕ್ಷಾ ಅಧಿಸೂಚನೆ: ನಿಮ್ಮ ಜ್ಞಾಪನೆಗಳು ಕೆಲಸ ಮಾಡುತ್ತಿವೆ!'
  },
  ta: {
    title: 'மருந்து நினைவூட்டல்',
    body: (name) => `${name} மருந்து சாப்பிட வேண்டிய நேரம்`,
    test: 'சோதனை அறிவிப்பு: உங்கள் நினைவூட்டல்கள் செயல்படுகின்றன!'
  },
  te: {
    title: 'మందుల రిమైండర్',
    body: (name) => `${name} వేసుకునే సమయం`,
    test: 'టెస్ట్ నోటిఫికేషన్: మీ రిమైండర్లు పని చేస్తున్నాయి!'
  }
};

function buildPayload(lang, reminder) {
  const code = messages[lang] ? lang : 'en';
  const m = messages[code];
  if (!reminder) return { title: m.title, body: m.test, tag: 'test', lang: code };
  const name = reminder.dose ? `${reminder.medicine} (${reminder.dose})` : reminder.medicine;
  return { title: m.title, body: m.body(name), tag: `med-${reminder.id}`, lang: code };
}

module.exports = { buildPayload, LANGS: Object.keys(messages) };
