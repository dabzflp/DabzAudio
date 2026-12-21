const params = new URLSearchParams(location.search);
const featuredId = params.get("featured") || "";
const id = params.get("id") || "";
const status = document.getElementById("cardStatus");
const slot = document.getElementById("cardSlot");
const featured = /^[1-9]\d*$/.test(featuredId);
const cardId = featured ? featuredId : id;

if (!/^[1-9]\d*$/.test(cardId)) {
  status.textContent = "This release link is missing its card.";
} else {
  const viewer = window.HubAlbum.viewerKey();
  const path = featured ? "featured" : "posts";
  fetch(`${window.API_BASE}/api/${path}/${encodeURIComponent(cardId)}?viewer=${encodeURIComponent(viewer)}`)
    .then((response) => response.ok ? response.json() : Promise.reject(response))
    .then((post) => {
      if (!window.HubAlbum.isAlbum(post)) {
        status.textContent = "This post is not a release card.";
        return;
      }
      document.title = `${post.title} by ${post.author} | DabzAudio`;
      status.classList.add("hidden");
      slot.append(window.HubAlbum.mount(post, { publicPage: true }));
    })
    .catch(() => {
      status.textContent = "This release card could not be loaded.";
    });
}
