self.addEventListener("push", event => {
  const purchases = event.data?.json()?.purchases === true;
  event.waitUntil(self.registration.showNotification("Controle Renda", {
    body: "Há novidades no seu controle financeiro.",
    tag: "controle-renda",
    data: { purchases },
  }));
});
self.addEventListener("notificationclick", event => {
  event.notification.close();
  event.waitUntil(self.clients.openWindow(event.notification.data?.purchases ? "/#identificar" : "/"));
});
