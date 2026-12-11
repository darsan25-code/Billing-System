/**
 * app.js – Application entry point
 * Initialises the layout components and loads the default page.
 *
 * Project: Sree Vel Murugan Hardware and Tiles – Billing System
 */

document.addEventListener('DOMContentLoaded', async () => {
  // Initialise local database (with safe IndexedDB recovery if localStorage was cleared)
  if (typeof DB !== 'undefined') {
    if (typeof DB.initAsync === 'function') {
      await DB.initAsync();
    } else {
      DB.init();
    }
  }

  // Mount layout components
  Sidebar.mount(document.getElementById('sidebar'));
  Navbar.mount(document.getElementById('navbar'));

  // Start the client-side router (defaults to Dashboard)
  Router.init();
});
