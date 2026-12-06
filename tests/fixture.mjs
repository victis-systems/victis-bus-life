// Builds small GTFS zips for the tests, so nothing needs downloading.
import { zipSync, strToU8 } from '../vendor/fflate.js';

export const TZ = 'America/New_York';

export const FILES = {
  'agency.txt': 'agency_id,agency_name,agency_url,agency_timezone\nA1,Testville Transit,https://example.org,America/New_York\n',
  // BOM, quoted names with commas and doubled quotes, a station with platforms.
  'stops.txt': '﻿stop_id,stop_code,stop_name,stop_lat,stop_lon,location_type,parent_station\n' +
    'ST,,Central Station,40.0,-75.0,1,\n' +
    'P1,101,"Central Station, Bay 1",40.0001,-75.0001,0,ST\n' +
    'P2,102,"Central Station ""Bay 2""",40.0002,-75.0002,0,ST\n' +
    'M,200,Main & 1st,40.01,-75.01,0,\n' +
    'E,300,End of Line,40.02,-75.02,0,\n' +
    'U,400,Untimed Stop,40.015,-75.015,0,\n' +
    'X,,Entrance,40.0,-75.0,2,ST\n',
  'routes.txt': 'route_id,agency_id,route_short_name,route_long_name,route_type,route_color\n' +
    'R1,A1,1,Crosstown,3,ff0000\n' +
    'R2,A1,,Express Shuttle,3,not-a-color\n' +
    'R10,A1,10,Ten,3,\n',
  'calendar.txt': 'service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\n' +
    'WK,1,1,1,1,1,0,0,20260101,20271231\n' +
    'SA,0,0,0,0,0,1,0,20260101,20271231\n',
  'calendar_dates.txt': 'service_id,date,exception_type\nWK,20261225,2\nHOL,20261225,1\n',
  'trips.txt': 'route_id,service_id,trip_id,trip_headsign,direction_id\n' +
    'R1,WK,T1,End of Line,0\n' +
    'R1,WK,T2,Central Station,1\n' +
    'R1,HOL,T3,End of Line,0\n' +
    'R2,WK,F1,End of Line,0\n' +
    'R1,WK,LATE,,0\n' +
    'R10,SA,S1,Main,0\n' +
    'R1,WK,ORPHAN,Nowhere,0\n' +
    'NOROUTE,WK,BAD,Bad,0\n',
  // CRLF line ends, an untimed stop, no pickup at one stop, unsorted rows.
  'stop_times.txt': [
    'trip_id,arrival_time,departure_time,stop_id,stop_sequence,pickup_type',
    'T1,08:00:00,08:00:00,P1,1,0',
    'T1,08:30:00,08:30:00,E,4,0',
    'T1,,,U,2,0',
    'T1,08:20:00,08:20:00,M,3,0',
    'T2,09:00:00,09:00:00,E,1,0',
    'T2,09:10:00,09:10:00,M,2,1',
    'T2,09:20:00,09:20:00,P2,3,0',
    'T3,10:00:00,10:00:00,P1,1,0',
    'T3,10:30:00,10:30:00,E,2,0',
    'F1,00:00:00,00:00:00,P1,1,0',
    'F1,00:15:00,00:15:00,E,2,0',
    'LATE,25:10:00,25:10:00,P1,1,0',
    'LATE,25:40:00,25:40:00,E,2,0',
    'S1, 7:05:00, 7:05:00,P1,1,0',
    'S1,7:25:00,7:25:00,M,2,0',
    'BAD,08:00:00,08:00:00,P1,1,0',
    'T1,08:00:00,08:00:00,NOSTOP,9,0',
  ].join('\r\n') + '\r\n',
  'frequencies.txt': 'trip_id,start_time,end_time,headway_secs\nF1,07:00:00,08:00:00,1200\nF1,bad,08:00:00,60\n',
  'feed_info.txt': 'feed_publisher_name,feed_publisher_url,feed_lang,feed_start_date,feed_end_date,feed_version\nTestville,https://example.org,en,20260101,20271231,v7\n',
};

export function makeZip(files = FILES, folder = 'gtfs/') {
  const z = {};
  for (const [k, v] of Object.entries(files)) z[folder + k] = typeof v === 'string' ? strToU8(v) : v;
  return zipSync(z, { level: 6 });
}

export function makeStoredZip(files = FILES) {
  const z = {};
  for (const [k, v] of Object.entries(files)) z[k] = [strToU8(v), { level: 0 }];
  return zipSync(z);
}

// One MobilityData catalog entry, as in catalogs/sources/gtfs/schedule/*.json.
export function entry(id, over = {}) {
  return {
    mdb_source_id: id,
    data_type: 'gtfs',
    provider: 'Agency ' + id,
    name: '',
    status: 'active',
    location: { country_code: 'US', subdivision_name: 'Maryland', municipality: 'Town ' + id,
      bounding_box: { minimum_latitude: 39.1234, minimum_longitude: -76.5555, maximum_latitude: 39.4, maximum_longitude: -76.2 } },
    urls: { direct_download: `https://agency${id}.example.org/gtfs.zip`, latest: `https://storage.googleapis.com/x/${id}/latest.zip`, license: '' },
    ...over,
  };
}
