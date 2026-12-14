// The More from the same maker card on the Settings page: the other two tools, as the README lists
// them. Each of the three has this card; change the words in all of them together.

const TOOLS = [
  {
    name: "Habit Tracker",
    url: "https://arindambose.com/personal-habit-tracker/",
    about: "Tick off your daily habits, log sleep and screen time, and see your scores, streaks, heatmaps and monthly reports.",
  },
  {
    name: "RDR2 Crafting Guide",
    url: "https://arindambose.com/rdr2-crafting-guide/",
    about: "For Red Dead Redemption 2's story mode: what you can craft, what it needs, and what you already have.",
  },
];

export function MoreToolsCard() {
  return (
    <section class="panel settings">
      <h2>More from the same maker</h2>
      <p class="muted">
        Two more free tools, made the same way: no ads, no sign-up, they work offline, and what you enter
        stays with you. Each opens in a new tab.
      </p>
      <ul class="more-tools">
        {TOOLS.map((tool) => (
          <li>
            <a href={tool.url} target="_blank" rel="noopener noreferrer">
              <b>{tool.name}</b>
              <span class="small">{tool.about}</span>
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}
