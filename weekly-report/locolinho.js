'use strict';

const { createStore } = require('./store');

const club = {
  clubId: '492736',
  clubName: 'Locolinho',
  channelId: '1570161388481945661',
  reportChannelId: '1570488814567428106',
  roleId: '1570482104788197409',
  firstWeek: '2026-11-09',
};

module.exports = { club, store: createStore('weeklyReportsLocolinho.json', club, club.firstWeek) };
