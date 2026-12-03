var assert = require('assert'),
    crypto = require('crypto'),
    fs = require('fs'),
    smpp = require('..');

describe('Server', function() {
	var server;

	before(function() {
		server = smpp.createServer();
	});

	describe('#listen()', function() {
		beforeEach(function (done) {
			server.listen(6789, done);
		});

		afterEach(function (done) {
			server.once('close', done);
			server.close();
		});

		it('should bind to a custom port', function() {
			assert.ok(server.address().port === 6789, 'Invalid custom port');
		});

	});

	describe('#listenRandomPort()', function() {
		beforeEach(function (done) {
			server.listen(0, done);
		});

		afterEach(function (done) {
			server.once('close', done);
			server.close();
		});

		var port;

		it('should bind to a random port', function() {
			port = server.address().port;
			assert.ok(port > 0, 'Invalid first random port');
		});

		it('should bind to another random port', function() {
			var newPort = server.address().port;
			assert.ok(newPort > 0, 'Invalid second random port');
			assert.notEqual(newPort, port, 'Both random ports are equal!');
		});
	});

});

describe('Session', function() {
	var server, port, secure = {}, autoresponder = {};

	var sessionHandler = function(session) {
		session.on('enquire_link', function(pdu) {
			session.send(pdu.response());
		});
		session.on('submit_sm', function(pdu) {
			var response = pdu.response();
			response.message_id = "123456789 sent to " + pdu.destination_addr; // Injected to verify the data received by the server
			session.send(response);
		});
	};

	var sessionHandlerAutoresponder = function(session) {
		session.on('pdu', function(pdu) {
			session.send(pdu.response()); // Always reply
		});
	};

	beforeEach(function(done) {
		server = smpp.createServer({}, sessionHandler);
		server.listen(0, done);
		port = server.address().port;
	});

	beforeEach(function(done) {
		autoresponder.server = smpp.createServer({}, sessionHandlerAutoresponder);
		autoresponder.server.listen(0, done);
		autoresponder.port = autoresponder.server.address().port;
	});

	beforeEach(function(done) {
		secure.server = smpp.createServer({
			key: fs.readFileSync(__dirname + '/fixtures/server.key'),
			cert: fs.readFileSync(__dirname + '/fixtures/server.crt')
		}, sessionHandler);
		secure.server.listen(0, done);
		secure.port = secure.server.address().port;
	});

	afterEach(function(done) {
		server.sessions.forEach(function(session) {
			session.close();
		});
		server.close(done);
	});

	afterEach(function(done) {
		autoresponder.server.sessions.forEach(function(session) {
			session.close();
		});
		autoresponder.server.close(done);
	});

	afterEach(function(done) {
		secure.server.sessions.forEach(function(session) {
			session.close();
		});
		secure.server.close(done);
	});

	describe('smpp.connect()', function() {
		it('should use 2775 or 3550 as default port', function() {
			var session = smpp.connect();
			session.on('error', function() {});
			assert.equal(session.options.port, 2775);

			session = smpp.connect({tls: true});
			session.on('error', function() {});
			assert.equal(session.options.port, 3550);

			session = smpp.connect('smpp://localhost');
			session.on('error', function() {});
			assert.equal(session.options.port, 2775);

			session = smpp.connect('ssmpp://localhost');
			session.on('error', function() {});
			assert.equal(session.options.port, 3550);
		});

		it('should be backward compatible', function() {
			var session = smpp.connect('127.0.0.1');
			session.on('error', function() {});
			assert.equal(session.options.port, 2775);
			assert.equal(session.options.host, '127.0.0.1');

			session = smpp.connect('127.0.0.1', 1234);
			session.on('error', function() {});
			assert.equal(session.options.port, 1234);
			assert.equal(session.options.host, '127.0.0.1');
		});

		it('should properly parse connection url', function() {
			var session = smpp.connect('smpp://127.0.0.1:1234');
			session.on('error', function() {});
			assert.equal(session.options.port, 1234);
			assert.equal(session.options.host, '127.0.0.1');

			session = smpp.connect('ssmpp://localhost');
			session.on('error', function() {});
			assert(session.options.tls);

			session = smpp.connect({ url: 'ssmpp://127.0.0.1:1234'});
			session.on('error', function() {});
			assert(session.options.tls);
			assert.equal(session.options.port, 1234);
			assert.equal(session.options.host, '127.0.0.1');
		});

		it('should successfully establish a connection', function(done) {
			smpp.connect({ port: port }, function() {
				done();
			});
		});

		it('should successfully establish a secure connection', function(done) {
			var session = smpp.connect({
				port: secure.port,
				tls: true,
				rejectUnauthorized: false
			}, function() {
				// The server may not have registered its side of the session yet, so the
				// afterEach hook cannot close it for us — leaving the socket open would
				// stall secure.server.close().
				session.close();
				done();
			});
		});

		it('should successfully connect by instantiating a Session directly, skipping the smpp.connect() factory', function(done) {
			// There are some clients using this approach.
			// This should be deprecated in the future to make sure every client connection goes through the factory method.
			var session = new smpp.Session({
				host: "127.0.0.1",
				port: port
			});
			session.on("connect", done);
		});
	});

	describe('#send()', function() {
		it('should successfully send a pdu', function(done) {
			var session = smpp.connect({ port: port }, function() {
				var pdu = new smpp.PDU('enquire_link');
				session.send(pdu, done.bind(this, null));
			});
		});

		it('should successfully send a pdu using shorthand methods', function(done) {
			var session = smpp.connect({ port: port, auto_enquire_link_period:10000 }, function() {
				session.enquire_link(done.bind(this, null));
			});
		});

		it('should successfully send a pdu on a secure connection', function(done) {
			var session = smpp.connect({
				port: secure.port,
				tls: true,
				rejectUnauthorized: false
			}, function() {
				session.enquire_link(done.bind(this, null));
			});
		});

		it('should successfully send a pdu and receive its response', function(done) {
			var session = smpp.connect({ port: port }, function() {
				session.submit_sm({
					destination_addr: "+01123456789",
					short_message: "Hello!"
				}, function(pdu) {
					assert.equal(pdu.command, "submit_sm_resp");
					assert.equal(pdu.command_status, smpp.ESME_ROK);
					assert.equal(pdu.message_id, "123456789 sent to +01123456789");
					done();
				});
			});
		});

		it('should successfully receive matching responses for any pdu sent with a generic autoreply server handler', function(done) {
			var session = smpp.connect({ port: autoresponder.port}, function() {
				session.bind_transceiver({}, function(pdu) {
					assert.equal(pdu.command, "bind_transceiver_resp");
					session.bind_receiver({}, function(pdu) {
						assert.equal(pdu.command, "bind_receiver_resp");
						session.bind_transmitter({}, function(pdu) {
							assert.equal(pdu.command, "bind_transmitter_resp");
							done();
						});
					});
				});
			});
		});

		it('should receive failure callback', function(done) {
			var session = smpp.connect({ port: autoresponder.port}, function() {
				session.bind_transceiver({}, function(pdu) {
					session.socket.writable = false;
					session.submit_sm(new smpp.PDU('submit_sm'), function(pdu) {
						throw Error('There should not be response');
					},
					function(pdu) {
						throw Error('There should not be request call');
					},
					function(pdu) {
						assert.equal(pdu.command, 'submit_sm');
						assert.equal(pdu.command_status, smpp.ESME_RSUBMITFAIL);
						done();
					});
				});
			});
		});
	});

	describe('#tls', function() {
		it('should be false on an incoming session of a plain server', function(done) {
			var client;
			server.once('session', function(session) {
				assert.strictEqual(session.tls, false);
				client.close();
				done();
			});
			client = smpp.connect({ port: port });
			client.on('error', done);
		});

		it('should be true on an incoming session of a secure server', function(done) {
			var client;
			secure.server.once('session', function(session) {
				assert.strictEqual(session.tls, true);
				client.close();
				done();
			});
			client = smpp.connect({ port: secure.port, tls: true, rejectUnauthorized: false });
			client.on('error', done);
		});

		it('should be true on a client session connected through an ssmpp url', function(done) {
			var session = smpp.connect('ssmpp://localhost:' + secure.port, function() {
				assert.strictEqual(session.tls, true);
				session.close();
				done();
			});
			session.on('error', done);
		});

		it('should be false on a client session connected through an smpp url', function(done) {
			var session = smpp.connect('smpp://localhost:' + port, function() {
				assert.strictEqual(session.tls, false);
				session.close();
				done();
			});
			session.on('error', done);
		});

		it('should be true on a client session connected with the tls option', function(done) {
			var session = smpp.connect({
				host: 'localhost',
				port: secure.port,
				tls: true
			}, function() {
				assert.strictEqual(session.tls, true);
				session.close();
				done();
			});
			session.on('error', done);
		});

		it('should be false on a session instantiated directly without the tls option', function(done) {
			var session = new smpp.Session({ host: 'localhost', port: port });
			session.on('error', done);
			session.on('connect', function() {
				assert.strictEqual(session.tls, false);
				session.close();
				done();
			});
		});
	});

	describe('#getPeerCertificate()', function() {
		var fixtureNotAfter = new crypto.X509Certificate(
			fs.readFileSync(__dirname + '/fixtures/server.crt')
		).validTo;

		it('should return the certificate presented by the server on a secure client session', function(done) {
			var session = smpp.connect({
				port: secure.port,
				tls: true,
				rejectUnauthorized: false
			}, function() {
				var cert = session.getPeerCertificate();
				assert.ok(cert, 'No certificate returned');
				assert.strictEqual(cert.valid_to, fixtureNotAfter);
				assert.strictEqual(cert.issuerCertificate, undefined, 'Should not be detailed by default');
				session.close();
				done();
			});
			session.on('error', done);
		});

		it('should return undefined on a plain client session', function(done) {
			var session = smpp.connect({ port: port }, function() {
				assert.strictEqual(session.getPeerCertificate(), undefined);
				session.close();
				done();
			});
			session.on('error', done);
		});

		it('should return an empty object, not undefined, on a secure server session which did not request a client certificate', function(done) {
			var client;
			secure.server.once('session', function(session) {
				// An empty object means "TLS is up, but the peer sent no certificate", which is a
				// different situation than "this session is not TLS at all" (undefined).
				assert.notStrictEqual(session.getPeerCertificate(), undefined);
				assert.deepStrictEqual(session.getPeerCertificate(), {});
				client.close();
				done();
			});
			client = smpp.connect({ port: secure.port, tls: true, rejectUnauthorized: false });
			client.on('error', done);
		});

		it('should return a detailed certificate when asked for one', function(done) {
			var session = smpp.connect({
				port: secure.port,
				tls: true,
				rejectUnauthorized: false
			}, function() {
				var cert = session.getPeerCertificate(true);
				assert.ok(cert.issuerCertificate, 'issuerCertificate is missing from the detailed certificate');
				session.close();
				done();
			});
			session.on('error', done);
		});

		it('should not throw when called before the handshake has completed', function(done) {
			var session = smpp.connect({ port: secure.port, tls: true, rejectUnauthorized: false });
			assert.doesNotThrow(function() {
				session.getPeerCertificate();
			});
			session.on('error', done);
			session.on('secureConnect', function() {
				session.close();
				done();
			});
		});

		it('should not throw when called after the session has been closed', function(done) {
			var session = smpp.connect({
				port: secure.port,
				tls: true,
				rejectUnauthorized: false
			}, function() {
				session.close(function() {
					assert.doesNotThrow(function() {
						session.getPeerCertificate();
					});
					done();
				});
			});
			session.on('error', done);
		});
	});

});

describe('Session response_timeout', function() {
	// The server never answers on its own: each test decides if and when it does.
	var server, port, received, clients;

	beforeEach(function(done) {
		received = [];
		clients = [];
		server = smpp.createServer({}, function(session) {
			session.on('error', function() {});
			session.on('pdu', function(pdu) {
				received.push({ session: session, pdu: pdu });
			});
		});
		server.listen(0, done);
		port = server.address().port;
	});

	afterEach(function(done) {
		clients.forEach(function(session) {
			session.destroy();
		});
		server.sessions.forEach(function(session) {
			session.destroy();
		});
		server.close(done);
	});

	function connect(options, callback) {
		options.port = port;
		var session = smpp.connect(options, function() {
			callback(session);
		});
		clients.push(session);
		return session;
	}

	function closeFromServerOnceReceived(count) {
		if (received.length < count) {
			setTimeout(closeFromServerOnceReceived, 1, count);
			return;
		}
		received[0].session.destroy();
	}

	function submitSm() {
		return new smpp.PDU('submit_sm', {
			destination_addr: '+01123456789',
			short_message: 'Hello!'
		});
	}

	function unexpected(done, what) {
		return function() {
			done(new Error('Unexpected ' + what));
		};
	}

	it('should fail a request with ERESPONSETIMEOUT and the request pdu when no response arrives in time', function(done) {
		connect({ response_timeout: 20 }, function(session) {
			var pdu = submitSm(), events = [];
			session.on('response_timeout', function(timedOut) {
				events.push(timedOut);
			});
			session.send(pdu, unexpected(done, 'response'), null, function(failed, err) {
				assert.strictEqual(failed, pdu);
				assert.equal(failed.command, 'submit_sm');
				assert.ok(failed.sequence_number > 0);
				// No status was received from the peer, so none is made up.
				assert.strictEqual(failed.command_status, 0);
				assert.ok(err instanceof Error);
				assert.equal(err.code, 'ERESPONSETIMEOUT');
				assert.equal(err.timeout, 20);
				assert.deepStrictEqual(events, [pdu]);
				assert.deepStrictEqual(session._callbacks, {});
				done();
			});
		});
	});

	it('should emit response_timeout for a request sent without a failureCallback', function(done) {
		connect({ response_timeout: 20 }, function(session) {
			session.submit_sm({ destination_addr: '+01123456789' }, unexpected(done, 'response'));
			session.on('response_timeout', function(pdu) {
				assert.equal(pdu.command, 'submit_sm');
				assert.deepStrictEqual(session._callbacks, {});
				done();
			});
		});
	});

	it('should not time out requests by default, nor with a response_timeout of 0', function(done) {
		var connected = 0;
		[{}, { response_timeout: 0 }].forEach(function(options) {
			connect(options, function(session) {
				var pdu = submitSm();
				session.on('response_timeout', unexpected(done, 'response_timeout event'));
				session.send(pdu, unexpected(done, 'response'), null, unexpected(done, 'failure'));
				assert.strictEqual(session._callbacks[pdu.sequence_number].timer, null);
				if (++connected === 2) {
					setTimeout(function() {
						clients.forEach(function(client) {
							assert.equal(Object.keys(client._callbacks).length, 1);
						});
						done();
					}, 30);
				}
			});
		});
	});

	it('should reject invalid response_timeout values', function() {
		[-1, NaN, Infinity, '1000', true, 0x80000000].forEach(function(value) {
			assert.throws(function() {
				smpp.connect({ port: port, response_timeout: value });
			}, RangeError, 'connect() accepted ' + value);
			assert.throws(function() {
				smpp.createServer({ response_timeout: value });
			}, RangeError, 'createServer() accepted ' + value);
		});
		[undefined, null, 0, 1, 0x7fffffff].forEach(function(value) {
			smpp.createServer({ response_timeout: value });
		});
	});

	it('should clear the timer when the response arrives in time', function(done) {
		server.once('session', function(serverSession) {
			serverSession.on('submit_sm', function(pdu) {
				serverSession.send(pdu.response());
			});
		});
		connect({ response_timeout: 30 }, function(session) {
			var pdu = submitSm(), entry;
			session.on('response_timeout', unexpected(done, 'response_timeout event'));
			session.send(pdu, function(response) {
				assert.equal(response.command, 'submit_sm_resp');
				assert.strictEqual(entry.timer, null);
				assert.deepStrictEqual(session._callbacks, {});
				// Outlive the timeout, in case the timer was not cleared after all.
				setTimeout(done, 50);
			}, null, unexpected(done, 'failure'));
			entry = session._callbacks[pdu.sequence_number];
			assert.ok(entry.timer);
		});
	});

	it('should not call any callback for a response arriving after the timeout, but still emit it', function(done) {
		var held = null, timedOut = false, failures = 0;
		// The server answers only once the client has timed out, whatever the scheduling.
		function respondLate() {
			if (held && timedOut) held.session.send(held.pdu.response());
		}
		server.once('session', function(serverSession) {
			serverSession.on('submit_sm', function(pdu) {
				held = { session: serverSession, pdu: pdu };
				respondLate();
			});
		});
		connect({ response_timeout: 20 }, function(session) {
			var pduEvents = 0;
			session.on('pdu', function() {
				pduEvents++;
			});
			session.on('submit_sm_resp', function(response) {
				assert.equal(response.sequence_number, held.pdu.sequence_number);
				assert.equal(pduEvents, 1);
				setImmediate(function() {
					assert.equal(failures, 1);
					done();
				});
			});
			session.send(submitSm(), unexpected(done, 'response callback'), null, function(pdu, err) {
				failures++;
				assert.equal(err.code, 'ERESPONSETIMEOUT');
				timedOut = true;
				respondLate();
			});
		});
	});

	it('should fail every pending request exactly once, with its own pdu, when the session closes', function(done) {
		connect({ response_timeout: 1000 }, function(session) {
			var sent = [submitSm(), submitSm(), new smpp.PDU('query_sm')], failures = [], aborted = [];
			session.on('response_aborted', function(pdu) {
				aborted.push(pdu);
			});
			sent.forEach(function(pdu) {
				session.send(pdu, unexpected(done, 'response'), null, function(failed, err) {
					failures.push({ pdu: failed, err: err });
				});
			});
			var entries = sent.map(function(pdu) {
				return session._callbacks[pdu.sequence_number];
			});
			session.on('close', function() {
				// Settled before 'close' is emitted.
				assert.deepStrictEqual(failures.map(function(f) { return f.pdu; }), sent);
				failures.forEach(function(f) {
					assert.equal(f.err.code, 'ESESSIONCLOSED');
					assert.strictEqual(f.err.cause, undefined);
					assert.strictEqual(f.pdu.command_status, 0);
				});
				assert.deepStrictEqual(aborted, sent);
				assert.deepStrictEqual(session._callbacks, {});
				entries.forEach(function(entry) {
					assert.strictEqual(entry.timer, null);
				});
				setImmediate(function() {
					assert.equal(failures.length, 3);
					done();
				});
			});
			closeFromServerOnceReceived(3);
		});
	});

	it('should fail a pending request once when a socket error is followed by close, with the error as cause', function(done) {
		connect({ response_timeout: 1000 }, function(session) {
			var boom = new Error('boom'), failures = [];
			session.on('error', function(e) {
				assert.strictEqual(e, boom);
				assert.equal(failures.length, 0, 'failed on error rather than on close');
			});
			session.on('close', function() {
				setTimeout(function() {
					assert.equal(failures.length, 1);
					assert.equal(failures[0].code, 'ESESSIONCLOSED');
					assert.strictEqual(failures[0].cause, boom);
					done();
				}, 10);
			});
			session.send(submitSm(), unexpected(done, 'response'), function() {
				session.socket.destroy(boom);
			}, function(pdu, err) {
				failures.push(err);
			});
		});
	});

	it('should report a request exactly once when the socket is destroyed while writing it', function(done) {
		connect({ response_timeout: 1000 }, function(session) {
			var failures = [];
			session.on('error', function() {});
			session.on('close', function() {
				// Leave room for a write callback that runs after 'close'.
				setTimeout(function() {
					assert.equal(failures.length, 1);
					done();
				}, 20);
			});
			session.send(submitSm(), unexpected(done, 'response'), null, function(pdu, err) {
				failures.push(err);
			});
			session.socket.destroy(new Error('boom'));
		});
	});

	it('should not report a write failure for a request that already timed out', function(done) {
		connect({ response_timeout: 10 }, function(session) {
			var failures = [], writeCallback;
			// Hold the write so that it fails only after the timeout.
			session.socket.write = function(buffer, callback) {
				writeCallback = callback;
				return true;
			};
			session.send(submitSm(), unexpected(done, 'response'), unexpected(done, 'send'), function(pdu, err) {
				failures.push(err.code);
				if (failures.length > 1) return;
				writeCallback(new Error('EPIPE'));
				setImmediate(function() {
					assert.deepStrictEqual(failures, ['ERESPONSETIMEOUT']);
					done();
				});
			});
		});
	});

	it('should report a write failure the way it always did, and not time the request out afterwards', function(done) {
		connect({ response_timeout: 10 }, function(session) {
			var failures = [], writeError = new Error('EPIPE');
			session.on('response_timeout', unexpected(done, 'response_timeout event'));
			session.socket.write = function(buffer, callback) {
				setImmediate(callback, writeError);
				return true;
			};
			session.send(submitSm(), unexpected(done, 'response'), unexpected(done, 'send'), function(pdu, err) {
				failures.push(err);
				assert.equal(pdu.command_status, smpp.ESME_RSUBMITFAIL);
				assert.deepStrictEqual(session._callbacks, {});
				// Outlive the timeout, in case the timer was not cleared.
				setTimeout(function() {
					assert.deepStrictEqual(failures, [writeError]);
					done();
				}, 30);
			});
		});
	});

	it('should leave pending requests alone on close without response_timeout', function(done) {
		connect({}, function(session) {
			var pdu = submitSm();
			session.on('response_aborted', unexpected(done, 'response_aborted event'));
			session.send(pdu, unexpected(done, 'response'), null, unexpected(done, 'failure'));
			session.on('close', function() {
				setImmediate(function() {
					assert.ok(session._callbacks[pdu.sequence_number]);
					done();
				});
			});
			closeFromServerOnceReceived(1);
		});
	});

	it('should apply the server response_timeout option to the sessions it accepts', function(done) {
		var client;
		var timingOutServer = smpp.createServer({ response_timeout: 20 }, function(session) {
			session.on('error', function() {});
			session.deliver_sm({ source_addr: '+01123456789' }, unexpected(done, 'response'), null, function(pdu, err) {
				assert.equal(pdu.command, 'deliver_sm');
				assert.equal(err.code, 'ERESPONSETIMEOUT');
				assert.equal(err.timeout, 20);
				client.destroy();
				timingOutServer.close(function() {
					done();
				});
			});
		});
		timingOutServer.listen(0, function() {
			// The client never answers the deliver_sm.
			client = smpp.connect({ port: timingOutServer.address().port });
			client.on('error', function() {});
		});
	});

	it('should not let the timer of a request time out a newer request reusing its sequence_number', function(done) {
		connect({ response_timeout: 20 }, function(session) {
			// As when proxying, where sequence numbers are provided by the caller.
			var first = new smpp.PDU('submit_sm', { sequence_number: 42 });
			var second = new smpp.PDU('submit_sm', { sequence_number: 42 });
			session.send(first, unexpected(done, 'response to the first request'), null,
				unexpected(done, 'failure of the displaced request'));
			var firstEntry = session._callbacks[42];
			session.send(second, unexpected(done, 'response to the second request'), null, function(pdu, err) {
				assert.strictEqual(pdu, second);
				assert.equal(err.code, 'ERESPONSETIMEOUT');
				setImmediate(done);
			});
			assert.notStrictEqual(session._callbacks[42], firstEntry);
			assert.strictEqual(firstEntry.timer, null);
		});
	});
});

describe('Client/Server simulations', function() {

	describe('standard connection simulations', function() {
		var server, port, secure = {}, debugBuffer = [], lastServerError;

		beforeEach(function (done) {
			var sessionHandler = function (session) {
				debugBuffer = [];
				// We'll use the debug event to track what happened inside the server
				session.on('debug', function(type, msg, payload) {
					debugBuffer.push({type: type, msg: msg, payload: payload});
				});
				session.on('submit_sm', function (pdu) {
					var response = pdu.response();
					response.message_id = "123456789 sent to " + pdu.destination_addr; // Injected to verify the data received by the server
					session.send(response);
				});
				session.on('bind_transceiver', function (pdu) {
					// pause the session to prevent further incoming pdu events,
					// untill we authorize the session with some async operation.
					session.pause();
					var checkAsyncUserPass = function (user, pwd, onComplete) {
						setTimeout(function () {
							if (user === "FAKE_USER" && pwd === "FAKE_PASSWORD") {
								onComplete();
							} else {
								onComplete("invalid user and password combination");
							}
						}, 25); // Delayed processing simulation
					};
					checkAsyncUserPass(pdu.system_id, pdu.password, function (err) {
						if (err) {
							session.send(pdu.response({ command_status: smpp.ESME_RBINDFAIL}));
							session.close();
						} else {
							session.send(pdu.response());
							session.resume();
						}
					});
				});
				// Errors
				session.on('error', function (err) {
					lastServerError = err;
					session.close();
				});
			}
			server = smpp.createServer({}, sessionHandler);
			server.listen(0);
			port = server.address().port;

			secure.server = smpp.createServer({
				key: fs.readFileSync(__dirname + '/fixtures/server.key'),
				cert: fs.readFileSync(__dirname + '/fixtures/server.crt')
			}, sessionHandler);
			secure.server.listen(0, done);
			secure.port = secure.server.address().port;
		});

		afterEach(function (done) {
			server.sessions.forEach(function (session) {
				session.close();
			});
			server.close();

			secure.server.sessions.forEach(function (session) {
				session.close();
			});
			secure.server.close(done);
		});

		it('should successfully bind a transceiver with a hardcoded user/password', function (done) {
			var session = smpp.connect({port: port}, function () {
				session.bind_transceiver({
					system_id: 'FAKE_USER',
					password: 'FAKE_PASSWORD'
				}, function (pdu) {
					assert.equal(pdu.command, "bind_transceiver_resp");
					assert.equal(pdu.command_status, smpp.ESME_ROK);
					// send fake message
					session.submit_sm({
						destination_addr: "+01123456789",
						short_message: "Hello!"
					}, function (pdu) {
						assert.equal(pdu.command, "submit_sm_resp");
						assert.equal(pdu.command_status, smpp.ESME_ROK);
						assert.equal(pdu.message_id, "123456789 sent to +01123456789");
						done();
					});
				});
			});
		});

		it('should fail to bind a transceiver with a wrong hardcoded user/password', function (done) {
			var session = smpp.connect({port: port}, function () {
				session.bind_transceiver({
					system_id: 'FAKE_USER_INVALID',
					password: 'FAKE_PASSWORD_INVALID'
				}, function (pdu) {
					assert.equal(pdu.command, "bind_transceiver_resp");
					assert.equal(pdu.command_status, smpp.ESME_RBINDFAIL);
					done();
				});
			});
		});

		it('should successfully emit every expected debug log entry', function (done) {
			var session = smpp.connect({port: port}, function () {
				session.bind_transceiver({
					system_id: 'FAKE_USER',
					password: 'FAKE_PASSWORD'
				}, function (pdu) {
					assert.equal(pdu.command, "bind_transceiver_resp");
					assert.equal(pdu.command_status, smpp.ESME_ROK);

					// Read the server debug entries to find the relevant types that should have been emitted.
					var debugEntry, i;

					assert.notEqual(debugBuffer.length, 0, "Debug log is empty");

					for (i = 0, debugEntry = null; i < debugBuffer.length && debugEntry === null; i++) if (debugBuffer[i].type === "pdu.command.in") debugEntry = debugBuffer[i];
					assert.notEqual(debugEntry, null, "pdu.command.in entry not found in debug log");
					assert.equal(debugEntry ? debugEntry.msg : null, "bind_transceiver", "bind_transceiver command not found in log");

					for (i = 0, debugEntry = null; i < debugBuffer.length && debugEntry === null; i++) if (debugBuffer[i].type === "pdu.command.out") debugEntry = debugBuffer[i];
					assert.notEqual(debugEntry, null, "pdu.command.out entry not found in debug log");
					assert.equal(debugEntry ? debugEntry.msg : null, "bind_transceiver_resp", "bind_transceiver_resp command not found in log");

					done();
				});
			});
		});

		it('should fail to connect with an invalid port and trigger a ECONNREFUSED error', function (done) {
			var session = smpp.connect({port: 27750}, function () {});
			session.on('error', function (e) {
				// empty callback to catch emitted errors to prevent exit due unhandled errors
				assert.equal(e.code, "ECONNREFUSED");
				done();
			});
		});

		it('should fail to connect with an invalid host and trigger a EAI_AGAIN, ENOTFOUND or ESRCH error', function (done) {
			this.timeout(5000); // on Windows timeout is greater than 2000ms
			var session = smpp.connect({url: 'smpp://unknownhost:2775'});
			session.on('error', function (e) {
				// empty callback to catch emitted errors to prevent exit due unhandled errors
				assert.notEqual(-1, ["EAI_AGAIN", "ENOTFOUND", "ESRCH"].indexOf(e.code));
				done();
			});
		});

		it('should fail to connect with an invalid host and trigger a ETIMEOUT error', function (done) {
			var session = smpp.connect({url: 'smpp://1.1.1.1:2775', connectTimeout: 25});
			session.on('error', function (e) {
				// empty callback to catch emitted errors to prevent exit due unhandled errors
				assert.equal(e.code, "ETIMEOUT");
				done();
			});
		});

		it('should successfully emit every expected metric', function (done) {
			var clientMetricsEmitted = [], serverMetricsEmitted = [], metricsEntry = null;
			var session = smpp.connect({
				port: secure.port,
				tls: true,
				rejectUnauthorized: false
			}, function () {
				session.bind_transceiver({
					system_id: 'FAKE_USER',
					password: 'FAKE_PASSWORD'
				}, function (pdu) {
					session.close(function() {
						// Check client metrics
						for (i = 0, metricsEntry = null; i < clientMetricsEmitted.length && metricsEntry === null; i++) if (clientMetricsEmitted[i].event === "server.connected") metricsEntry = clientMetricsEmitted[i];
						assert.notEqual(metricsEntry.event, null, "server.connected entry not found in metrics");
						for (i = 0, metricsEntry = null; i < clientMetricsEmitted.length && metricsEntry === null; i++) if (clientMetricsEmitted[i].event === "pdu.command.out") metricsEntry = clientMetricsEmitted[i];
						assert.notEqual(metricsEntry.event, null, "pdu.command.out entry not found in metrics");
						for (i = 0, metricsEntry = null; i < clientMetricsEmitted.length && metricsEntry === null; i++) if (clientMetricsEmitted[i].event === "pdu.command.in") metricsEntry = clientMetricsEmitted[i];
						assert.notEqual(metricsEntry.event, null, "pdu.command.in entry not found in metrics");
						for (i = 0, metricsEntry = null; i < clientMetricsEmitted.length && metricsEntry === null; i++) if (clientMetricsEmitted[i].event === "server.disconnected") metricsEntry = clientMetricsEmitted[i];
						assert.notEqual(metricsEntry.event, null, "server.disconnected entry not found in metrics");
					})
				});
			});
			// Add metrics loggers
			session.on("metrics", function(event, value, payload, context) {
				clientMetricsEmitted.push({event: event, value: value, payload: payload});
			});
			secure.server.on("session", function(serverSession) {
				serverSession.on("metrics", function(event, value, payload, context) {
					serverMetricsEmitted.push({event: event, value: value, payload: payload});
				})
				serverSession.on("close", function() {
					// Check server metrics
					for (i = 0, metricsEntry = null; i < serverMetricsEmitted.length && metricsEntry === null; i++) if (serverMetricsEmitted[i].event === "client.connected") metricsEntry = serverMetricsEmitted[i];
					assert.notEqual(metricsEntry.event, null, "client.connected entry not found in metrics");
					for (i = 0, metricsEntry = null; i < serverMetricsEmitted.length && metricsEntry === null; i++) if (serverMetricsEmitted[i].event === "pdu.command.out") metricsEntry = serverMetricsEmitted[i];
					assert.notEqual(metricsEntry.event, null, "pdu.command.out entry not found in metrics");
					for (i = 0, metricsEntry = null; i < serverMetricsEmitted.length && metricsEntry === null; i++) if (serverMetricsEmitted[i].event === "pdu.command.in") metricsEntry = serverMetricsEmitted[i];
					assert.notEqual(metricsEntry.event, null, "pdu.command.in entry not found in metrics");
					for (i = 0, metricsEntry = null; i < serverMetricsEmitted.length && metricsEntry === null; i++) if (serverMetricsEmitted[i].event === "client.disconnected") metricsEntry = serverMetricsEmitted[i];
					assert.notEqual(metricsEntry.event, null, "client.disconnected entry not found in metrics");
					done();
				})
			});
		});
	});


	describe('heavy load simulations', function() {

		var server, port, lastServerError;

		beforeEach(function (done) {
			server = smpp.createServer({}, function (session) {
				session.on('bind_transceiver', function (pdu) {
					session.pause();
					setTimeout(function () {
						session.resume();
						session.send(pdu.response());
					}, 25); // Delayed processing simulation
				});
				// Errors
				session.on('error', function (err) {
					lastServerError = err;
					session.close();
				});
			});
			server.listen(0, done);
			port = server.address().port;
		});

		afterEach(function (done) {
			server.sessions.forEach(function (session) {
				session.close();
			});
			server.close(done);
		});

		it('should successfully have multiple sessions opened at the same time, closing them all afterwards', function (done) {
			var totalConnections = 100;
			var closedConnections = 0;
			for (var i = 0; i < totalConnections; i++) {
				smpp.connect({port: port}, function (session) {
					session.bind_transceiver({}, function (pdu) {
						assert.equal(pdu.command, "bind_transceiver_resp");
						session.close(function () {
							closedConnections++;
						});
					});
				});
			}
			var interval = setInterval( function() {
				var openConnections = 0;
				server.sessions.forEach(function (session) {
					if (!session.closed) openConnections++;
				});
				// Check if all sessions have been closed
				if (openConnections === 0 && closedConnections === totalConnections && server.sessions.length === 0) {
					clearInterval(interval);
					done(); // Test ok
				}
			}, 10);
		});
	});
});

describe('enquire_link', function() {
	var server, port, serverSessions;

	function listen(options, done) {
		serverSessions = [];
		server = smpp.createServer(options, function(session) {
			session.on('error', function() {}); // the tests tear clients down abruptly
			serverSessions.push(session);
		});
		server.listen(0, done);
		port = server.address().port;
	}

	// Connect a client and call back with the server's side of the session. The client's 'connect'
	// can come before the server has accepted the connection (seen on macOS), so wait for both.
	function connect(options, callback) {
		return smpp.connect(options, function() {
			if (serverSessions.length) {
				callback(serverSessions[0]);
			} else {
				server.once('session', callback);
			}
		});
	}

	afterEach(function(done) {
		server.sessions.forEach(function(session) {
			session.destroy();
		});
		server.close(done);
	});

	describe('auto_enquire_link_response', function() {
		beforeEach(function(done) {
			listen({ auto_enquire_link_response: true }, done);
		});

		it('should answer an incoming enquire_link without a handler', function(done) {
			var session = smpp.connect({ port: port }, function() {
				session.enquire_link(function(pdu) {
					assert.equal(pdu.command, 'enquire_link_resp');
					assert.equal(pdu.command_status, smpp.ESME_ROK);
					session.destroy(done);
				});
			});
		});

		it('should still emit the enquire_link event', function(done) {
			var session = connect({ port: port }, function(serverSession) {
				serverSession.on('enquire_link', function(pdu) {
					assert.equal(pdu.command, 'enquire_link');
					session.destroy(done);
				});
				session.enquire_link();
			});
		});

		it('should answer before emitting the events', function(done) {
			var session = connect({ port: port }, function(serverSession) {
				var sent = [];
				var send = serverSession.send;
				serverSession.send = function(pdu) {
					sent.push(pdu.command);
					return send.apply(this, arguments);
				};
				serverSession.on('pdu', function() {
					assert.deepEqual(sent, ['enquire_link_resp']);
				});
				serverSession.on('enquire_link', function() {
					assert.deepEqual(sent, ['enquire_link_resp']);
					session.destroy(done);
				});
				session.enquire_link();
			});
		});

		it('should be switchable at runtime', function(done) {
			var session = connect({ port: port }, function(serverSession) {
				serverSession.autoEnquireLinkResponse = false;
				session.enquire_link(function() {
					done(new Error('enquire_link should not have been answered'));
				});
				setTimeout(function() {
					session.destroy(done);
				}, 100);
			});
		});
	});

	describe('enquire_link_timeout', function() {
		beforeEach(function(done) {
			// Nothing on the server side answers enquire_link.
			listen({}, done);
		});

		it('should not answer an incoming enquire_link by default', function(done) {
			var session = smpp.connect({ port: port }, function() {
				session.enquire_link(function() {
					done(new Error('enquire_link should not have been answered'));
				});
				setTimeout(function() {
					session.destroy(done);
				}, 100);
			});
		});

		it('should emit enquire_link_timeout and close the session when no response arrives', function(done) {
			var timedOut = null;
			var session = smpp.connect({
				port: port,
				auto_enquire_link_period: 20,
				enquire_link_timeout: 50
			});
			session.on('enquire_link_timeout', function(pdu) {
				assert.equal(timedOut, null, 'only one timeout is expected before the session closes');
				timedOut = pdu;
			});
			session.on('close', function() {
				assert.ok(timedOut, 'enquire_link_timeout was not emitted');
				assert.equal(timedOut.command, 'enquire_link');
				assert.equal(timedOut.sequence_number, 1);
				done();
			});
		});

		it('should keep the session open when close_on_enquire_link_timeout is false', function(done) {
			var timeouts = 0;
			var session = smpp.connect({
				port: port,
				auto_enquire_link_period: 20,
				enquire_link_timeout: 30,
				close_on_enquire_link_timeout: false
			});
			session.on('close', function() {
				if (timeouts < 3) done(new Error('session closed on enquire_link timeout'));
			});
			session.on('enquire_link_timeout', function(pdu) {
				assert.equal(session._callbacks[pdu.sequence_number], undefined, 'the timed out callback was kept');
				if (++timeouts === 3) {
					// At most the enquire_link sent after the one that just timed out is still awaited.
					assert.ok(session._enquireLinkTimers.size <= 1, 'fired timers were kept: ' + session._enquireLinkTimers.size);
					session.destroy(done);
				}
			});
		});

		it('should not keep callbacks for enquire_link when no timeout is set', function(done) {
			var session = connect({ port: port, auto_enquire_link_period: 10 }, function(serverSession) {
				var received = 0;
				serverSession.on('enquire_link', function() {
					if (++received === 3) {
						assert.deepEqual(Object.keys(session._callbacks), []);
						session.destroy(done);
					}
				});
			});
		});

		it('should take the timeout from the option when startEnquireLink() is not given one', function(done) {
			var session = smpp.connect({ port: port, enquire_link_timeout: 30 }, function() {
				session.startEnquireLink(10);
			});
			session.on('close', done);
		});

		it('should ignore a negative timeout option', function(done) {
			var session = connect({
				port: port,
				auto_enquire_link_period: 10,
				enquire_link_timeout: -1
			}, function(serverSession) {
				serverSession.on('enquire_link', function(pdu) {
					serverSession.send(pdu.response());
				});
			});
			session.on('enquire_link_timeout', function() {
				done(new Error('enquire_link timed out'));
			});
			setTimeout(function() {
				session.destroy(done);
			}, 150);
		});

		it('should start a schedule requested before the connection is established', function(done) {
			var connected = false;
			var session = connect({ port: port }, function(serverSession) {
				serverSession.once('enquire_link', function() {
					session.destroy(done);
				});
			});
			session.on('connect', function() {
				connected = true;
			});
			session.on('debug', function(type) {
				if (type === 'pdu.command.out') {
					assert.ok(connected, 'enquire_link was sent before the connection was established');
				}
			});
			session.startEnquireLink(1);
			assert.equal(session._interval, 0, 'the schedule started before the connection was established');
		});

		it('should ignore a negative timeout given to startEnquireLink()', function(done) {
			var session = connect({ port: port }, function(serverSession) {
				serverSession.on('enquire_link', function(pdu) {
					serverSession.send(pdu.response());
				});
				session.startEnquireLink(10, -5);
			});
			session.on('enquire_link_timeout', function() {
				done(new Error('enquire_link timed out'));
			});
			setTimeout(function() {
				session.destroy(done);
			}, 100);
		});

		it('should not wait for a response to an enquire_link that could not be written', function(done) {
			var session = smpp.connect({ port: port }, function() {
				session.socket.write = function(buffer, callback) {
					process.nextTick(callback, new Error('write failed'));
					return false;
				};
				session.startEnquireLink(10, 30);
			});
			session.on('enquire_link_timeout', function() {
				done(new Error('enquire_link_timeout emitted for an enquire_link that was never written'));
			});
			setTimeout(function() {
				assert.equal(session._enquireLinkTimers.size, 0);
				session.destroy(done);
			}, 120);
		});

		// A peer that stopped answering and doesn't close its side of the connection either.
		function withDeadPeer(test) {
			return function(done) {
				var net = require('net');
				var sockets = [];
				var deadPeer = net.createServer({ allowHalfOpen: true }, function(socket) {
					sockets.push(socket);
				});
				deadPeer.listen(0, function() {
					test(deadPeer.address().port, function(err) {
						sockets.forEach(function(socket) {
							socket.destroy();
						});
						deadPeer.close(function() {
							done(err);
						});
					});
				});
			};
		}

		it('should keep waiting for the responses after close() and drop a half-open peer', withDeadPeer(function(deadPort, done) {
			var timedOut = false;
			var session = smpp.connect({
				port: deadPort,
				auto_enquire_link_period: 10,
				enquire_link_timeout: 50
			});
			session.once('send', function() {
				session.close();
			});
			session.on('enquire_link_timeout', function() {
				timedOut = true;
			});
			session.on('close', function() {
				assert.ok(timedOut, 'the session was not dropped by the enquire_link timeout');
				done();
			});
		}));

		it('should keep waiting for the responses when the schedule is replaced', withDeadPeer(function(deadPort, done) {
			var timedOut = false;
			var session = smpp.connect({
				port: deadPort,
				auto_enquire_link_period: 10,
				enquire_link_timeout: 50
			});
			session.once('send', function() {
				session.close();
				session.startEnquireLink(10, 50);
				assert.equal(session._enquireLinkTimers.size, 1, 'the awaited enquire_link was forgotten');
			});
			session.on('enquire_link_timeout', function() {
				timedOut = true;
			});
			session.on('close', function() {
				assert.ok(timedOut, 'the session was not dropped by the enquire_link timeout');
				done();
			});
		}));

		it('should not wait for a response to an enquire_link that failed to send synchronously', withDeadPeer(function(deadPort, done) {
			var session = smpp.connect({
				port: deadPort,
				auto_enquire_link_period: 10,
				enquire_link_timeout: 20
			}, function() {
				setImmediate(function() {
					// Unlike close(), this leaves the keepalive running against a socket that is no longer writable.
					session.socket.end();
				});
			});
			session.on('enquire_link_timeout', function() {
				done(new Error('enquire_link_timeout emitted for an enquire_link that was never sent'));
			});
			setTimeout(function() {
				assert.equal(session._enquireLinkTimers.size, 0);
				session.destroy();
				done();
			}, 100);
		}));

		it('should stop the keepalive synchronously on destroy()', function(done) {
			var session = smpp.connect({ port: port, auto_enquire_link_period: 10, enquire_link_timeout: 1000 }, function() {
				session.once('send', function() {
					session.destroy();
					assert.equal(session._interval, 0);
					assert.equal(session._enquireLinkTimers.size, 0);
					done();
				});
			});
			session.on('enquire_link_timeout', function() {
				done(new Error('enquire_link_timeout emitted after destroy()'));
			});
		});

		it('should not start sending enquire_link when closed from the connect listener', function(done) {
			var session = smpp.connect({ port: port, auto_enquire_link_period: 10 }, function() {
				session.close();
				setImmediate(function() {
					assert.equal(session._interval, 0, 'the interval was started after close()');
					done();
				});
			});
		});

		it('should stop sending enquire_link once the peer closes the session', function(done) {
			var session = connect({ port: port, auto_enquire_link_period: 10 }, function(serverSession) {
				serverSession.destroy();
			});
			session.on('close', function() {
				setTimeout(function() {
					assert.equal(session._interval, 0, 'the interval survived the close');
					done();
				}, 30);
			});
		});

		it('should stop sending enquire_link once the session is closed', function(done) {
			var session = smpp.connect({ port: port, auto_enquire_link_period: 10 }, function() {
				setTimeout(function() {
					assert.notEqual(session._interval, 0, 'the interval did not start');
					session.close();
					assert.equal(session._interval, 0, 'close() kept the interval');
				}, 5);
			});
			session.on('close', function() {
				setTimeout(function() {
					assert.equal(session._interval, 0, 'the interval survived the close');
					done();
				}, 30);
			});
		});

		it('should not time out when the peer answers', function(done) {
			var responses = 0;
			var session = connect({
				port: port,
				auto_enquire_link_period: 20,
				enquire_link_timeout: 200
			}, function(serverSession) {
				serverSession.on('enquire_link', function(pdu) {
					serverSession.send(pdu.response());
				});
			});
			session.on('enquire_link_timeout', function() {
				done(new Error('enquire_link timed out'));
			});
			session.on('enquire_link_resp', function() {
				responses++;
			});
			setTimeout(function() {
				assert.ok(responses >= 3, 'expected at least 3 responses, got ' + responses);
				session.destroy(done);
			}, 250);
		});

		it('should not apply response_timeout to the keepalive', function(done) {
			var responses = 0;
			var session = connect({
				port: port,
				response_timeout: 20,
				auto_enquire_link_period: 10,
				enquire_link_timeout: 500
			}, function(serverSession) {
				serverSession.on('enquire_link', function(pdu) {
					// Slower than response_timeout, well within enquire_link_timeout.
					setTimeout(function() {
						serverSession.send(pdu.response());
					}, 60);
				});
			});
			session.on('response_timeout', function() {
				done(new Error('response_timeout was applied to a keepalive enquire_link'));
			});
			session.on('enquire_link_timeout', function() {
				done(new Error('enquire_link timed out'));
			});
			session.on('enquire_link_resp', function() {
				if (++responses === 3) {
					session.on('response_aborted', function() {
						done(new Error('a keepalive enquire_link was reported as aborted'));
					});
					session.destroy(done);
				}
			});
		});

		it('should be startable and stoppable at runtime', function(done) {
			var sent = 0;
			var session = connect({ port: port }, function(serverSession) {
				serverSession.on('enquire_link', function(pdu) {
					sent++;
					serverSession.send(pdu.response());
				});
				session.startEnquireLink(20, 50);
				setTimeout(function() {
					assert.ok(sent >= 2, 'expected enquire_link to be sent, got ' + sent);
					session.stopEnquireLink();
					var sentWhenStopped = sent;
					setTimeout(function() {
						// One enquire_link may have been in flight when stopping.
						assert.ok(sent <= sentWhenStopped + 1, 'enquire_link kept being sent after stopEnquireLink()');
						session.destroy(done);
					}, 100);
				}, 100);
			});
		});

		it('should forget the awaited response when stopped', function(done) {
			var session = smpp.connect({ port: port }, function() {
				session.startEnquireLink(10, 50);
				setTimeout(function() {
					session.stopEnquireLink();
					assert.deepEqual(Object.keys(session._callbacks), [], 'stopEnquireLink() kept response callbacks');
				}, 15);
				setTimeout(function() {
					assert.ok(!session.closed, 'session was closed after stopEnquireLink()');
					session.destroy(done);
				}, 150);
			});
			session.on('enquire_link_timeout', function() {
				done(new Error('enquire_link_timeout emitted after stopEnquireLink()'));
			});
		});

		it('should reject a non-positive period', function(done) {
			var session = smpp.connect({ port: port }, function() {
				assert.throws(function() {
					session.startEnquireLink(0);
				}, TypeError);
				session.destroy(done);
			});
		});
	});

	describe('server sessions', function() {
		beforeEach(function(done) {
			listen({ auto_enquire_link_period: 20, enquire_link_timeout: 50 }, done);
		});

		it('should drop a client that does not answer enquire_link', function(done) {
			var serverTimedOut = false;
			var session = connect({ port: port }, function(serverSession) {
				serverSession.on('enquire_link_timeout', function() {
					serverTimedOut = true;
				});
			});
			session.on('error', function() {});
			session.on('close', function() {
				assert.ok(serverTimedOut, 'server session did not report the timeout');
				done();
			});
		});

		it('should keep a silent client when close_on_enquire_link_timeout is false', function(done) {
			server.close();
			listen({ auto_enquire_link_period: 10, enquire_link_timeout: 20, close_on_enquire_link_timeout: false }, function() {
				var timeouts = 0;
				var session = connect({ port: port }, function(serverSession) {
					serverSession.on('enquire_link_timeout', function() {
						if (++timeouts === 3) {
							session.destroy(done);
						}
					});
				});
				session.on('error', function() {});
				session.on('close', function() {
					if (timeouts < 3) done(new Error('server dropped the client'));
				});
			});
		});

		it('should keep a client that answers enquire_link', function(done) {
			var received = 0;
			var session = smpp.connect({ port: port, auto_enquire_link_response: true });
			session.on('enquire_link', function() {
				received++;
			});
			session.on('close', function() {
				done(new Error('session was closed'));
			});
			setTimeout(function() {
				assert.ok(received >= 3, 'expected at least 3 enquire_link, got ' + received);
				session.removeAllListeners('close');
				session.destroy(done);
			}, 250);
		});
	});
});

describe('Session#connect() reconnecting', function() {
	var net = require('net');
	var server, port, connections;

	beforeEach(function(done) {
		connections = 0;
		server = smpp.createServer({}, function(session) {
			connections++;
			session.on('error', function() {}); // the tests tear connections down abruptly
			session.on('enquire_link', function(pdu) {
				session.send(pdu.response());
			});
		});
		server.listen(0, done);
		port = server.address().port;
	});

	afterEach(function(done) {
		server.sessions.forEach(function(session) {
			session.destroy();
		});
		server.close(done);
	});

	// The server's side of the first connection. The client's 'connect' can come before the server has
	// accepted the connection (seen on macOS), so it may have to be waited for.
	function firstServerSession(callback) {
		if (server.sessions.length) {
			callback(server.sessions[0]);
		} else {
			server.once('session', callback);
		}
	}

	// Drop the first connection from the server side, once it is up on both sides.
	function dropFirstConnection() {
		server.once('session', function(serverSession) {
			setImmediate(function() {
				serverSession.destroy();
			});
		});
	}

	it('should receive PDUs again after reconnecting from the close event', function(done) {
		var session = smpp.connect({ port: port });
		session.once('connect', function() {
			// Some traffic on the first connection, so that its counters are not at zero.
			session.enquire_link(function() {
				firstServerSession(function(serverSession) {
					serverSession.destroy();
				});
			});
		});
		var closes = 0;
		var bytesIn = 0;
		session.on('debug', function(type, msg, payload) {
			if (type === 'socket.data.in') bytesIn += payload.bytes;
		});
		session.on('close', function() {
			if (++closes > 1) return;
			bytesIn = 0;
			assert.equal(session.closed, true);
			session.connect();
			assert.equal(session.closed, false);
			session.once('connect', function() {
				session.enquire_link(function(pdu) {
					assert.equal(pdu.command, 'enquire_link_resp');
					assert.equal(pdu.sequence_number, 1, 'sequence numbers did not start over');
					assert.equal(bytesIn, 16, 'socket.data.in did not count the bytes of the new connection');
					assert.equal(connections, 2);
					session.close(function() {
						assert.equal(closes, 2);
						done();
					});
				});
			});
		});
	});

	it('should reconnect from the error event and ignore the events of the failed connection', function(done) {
		// Find a port nobody listens on, fail to connect to it, then start listening there.
		var probe = net.createServer();
		probe.listen(0, function() {
			var freePort = probe.address().port;
			probe.close(function() {
				var session = smpp.connect({ port: freePort });
				var errors = 0, closes = 0, other;
				session.on('close', function() {
					closes++;
				});
				session.on('error', function(e) {
					errors++;
					assert.equal(e.code, 'ECONNREFUSED');
					other = smpp.createServer({}, function(serverSession) {
						serverSession.on('error', function() {});
						serverSession.on('enquire_link', function(pdu) {
							serverSession.send(pdu.response());
						});
					});
					other.listen(freePort, function() {
						session.connect();
						session.once('connect', function() {
							// The failed connection's 'close' has had its turn by now.
							setTimeout(function() {
								assert.equal(errors, 1);
								assert.equal(closes, 0, "the failed connection's 'close' was emitted");
								assert.equal(session.closed, false);
								session.enquire_link(function() {
									session.close(function() {
										assert.equal(closes, 1);
										other.close(done);
									});
								});
							}, 20);
						});
					});
				});
			});
		});
	});

	it('should replace a connection that is still open, without its close or error events', function(done) {
		var session = smpp.connect({ port: port });
		session.once('connect', function() {
			firstServerSession(function(first) {
				session.on('close', function() {
					done(new Error("the replaced connection's 'close' was emitted"));
				});
				session.on('error', function(e) {
					done(e);
				});
				session.connect();
				first.on('close', function() {
					session.enquire_link(function() {
						assert.equal(connections, 2);
						session.removeAllListeners('close');
						session.destroy(done);
					});
				});
			});
		});
	});

	it('should ignore an error of the replaced connection', function(done) {
		var session = smpp.connect({ port: port });
		session.once('connect', function() {
			var previous = session.socket;
			var connects = 0;
			session.connect();
			session.on('connect', function() {
				connects++;
			});
			session.on('secureConnect', function() {
				done(new Error("the replaced connection's secureConnect was emitted"));
			});
			session.on('close', function() {
				done(new Error("the replaced connection's close was emitted"));
			});
			session.on('error', function() {
				done(new Error("the replaced connection's error was emitted"));
			});
			previous.emit('error', new Error('late error of the previous connection'));
			previous.emit('connect');
			previous.emit('secureConnect');
			previous.emit('readable');
			previous.emit('close');
			assert.equal(connects, 0);
			assert.equal(session.closed, false);
			session.enquire_link(function() {
				assert.equal(connects, 1);
				session.removeAllListeners('close');
				session.destroy(done);
			});
		});
	});

	it('should forget the enquire_link awaited on the replaced connection', function(done) {
		var session = smpp.connect({ port: port, enquire_link_timeout: 1000 });
		session.once('connect', function() {
			// The server answers, but not before the connection is replaced.
			session.startEnquireLink(1);
			session.once('send', function() {
				assert.equal(session._enquireLinkTimers.size, 1);
				session.connect();
				assert.equal(session._enquireLinkTimers.size, 0);
				assert.equal(session._interval, 0);
				session.destroy(done);
			});
		});
	});

	it('should not let a write failing on the replaced connection drop a callback of the new one', function(done) {
		var session = smpp.connect({ port: port });
		var failures = 0;
		// Queued while connecting; it fails when connect() destroys that socket.
		session.enquire_link({}, function() {
			done(new Error('the replaced connection delivered a response'));
		}, null, function() {
			failures++;
		});
		session.connect();
		// The same sequence number, 1, on the new connection.
		session.enquire_link(function(pdu) {
			assert.equal(pdu.sequence_number, 1);
			setTimeout(function() {
				assert.equal(failures, 1, 'the write on the replaced connection did not fail');
				session.destroy(done);
			}, 20);
		});
	});

	it('should leave the session untouched when the options are rejected', function(done) {
		var session = smpp.connect({ port: port });
		session.once('connect', function() {
			session.options.port = 99999;
			assert.throws(function() {
				session.connect();
			}, /port/i);
			session.options.port = port;
			assert.equal(session.closed, false);
			session.enquire_link(function() {
				assert.equal(connections, 1);
				session.destroy(done);
			});
		});
	});

	it('should replace a connection that is still being established', function(done) {
		var session = smpp.connect({ port: port });
		session.on('error', done);
		session.connect();
		session.on('connect', function() {
			session.enquire_link(function() {
				session.destroy(done);
			});
		});
	});

	it('should discard a PDU the previous connection delivered only partly', function(done) {
		var enquireLink = new smpp.PDU('enquire_link', { sequence_number: 42 }).toBuffer();
		var sockets = [];
		var raw = net.createServer(function(socket) {
			sockets.push(socket);
			socket.on('error', function() {});
			if (sockets.length === 1) {
				// The length and part of the header; the rest never comes.
				socket.write(enquireLink.slice(0, 10));
			} else {
				socket.write(enquireLink);
			}
		});
		raw.listen(0, function() {
			var session = smpp.connect({ port: raw.address().port });
			session.on('error', done);
			session.on('debug', function(type) {
				if (type === 'socket.data.in' && sockets.length === 1) {
					setImmediate(function() {
						assert.ok(session._command_length, 'the partial PDU was not pending');
						session.connect();
					});
				}
			});
			session.on('enquire_link', function(pdu) {
				assert.equal(pdu.sequence_number, 42);
				session.destroy(function() {
					sockets.forEach(function(socket) {
						socket.destroy();
					});
					raw.close(function() {
						done();
					});
				});
			});
		});
	});

	it('should reconnect a secure session', function(done) {
		var secureServer = smpp.createServer({
			key: fs.readFileSync(__dirname + '/fixtures/server.key'),
			cert: fs.readFileSync(__dirname + '/fixtures/server.crt')
		}, function(serverSession) {
			serverSession.on('error', function() {});
			serverSession.on('enquire_link', function(pdu) {
				serverSession.send(pdu.response());
			});
		});
		secureServer.listen(0, function() {
			var secureConnects = 0;
			secureServer.once('session', function(serverSession) {
				setImmediate(function() {
					serverSession.destroy();
				});
			});
			var session = smpp.connect({ port: secureServer.address().port, tls: true });
			session.on('secureConnect', function() {
				if (++secureConnects === 1) {
					return;
				}
				session.enquire_link(function(pdu) {
					assert.equal(pdu.command, 'enquire_link_resp');
					session.destroy(function() {
						secureServer.close(done);
					});
				});
			});
			session.once('close', function() {
				session.connect();
			});
		});
	});

	it('should restart the enquire_link schedule on the new connection', function(done) {
		dropFirstConnection();
		var session = smpp.connect({ port: port, auto_enquire_link_period: 10, enquire_link_timeout: 200 });
		session.on('enquire_link_timeout', function() {
			done(new Error('enquire_link timed out'));
		});
		session.once('close', function() {
			assert.equal(session._interval, 0);
			session.connect();
			var responses = 0;
			session.on('enquire_link_resp', function() {
				if (++responses === 3) {
					session.destroy(done);
				}
			});
		});
	});

	it('should arm the connect timeout again', function(done) {
		dropFirstConnection();
		var session = smpp.connect({ port: port });
		session.once('close', function() {
			// A host name that never resolves, so only the connect timeout ends the attempt.
			session.options.host = 'example.invalid';
			session.options.lookup = function() {};
			session.options.connectTimeout = 25;
			session.connect();
			session.on('error', function(e) {
				assert.equal(e.code, 'ETIMEOUT');
				done();
			});
		});
	});

	it('should fail requests with a response_timeout that the replaced connection was waiting on', function(done) {
		var session = smpp.connect({ port: port, response_timeout: 1000 });
		session.once('connect', function() {
			// Nothing answers a submit_sm on this server.
			var failures = [];
			session.on('close', function() {
				done(new Error("the replaced connection's 'close' was emitted"));
			});
			session.submit_sm({ destination_addr: '123' }, function() {
				done(new Error('unexpected response'));
			}, null, function(pdu, err) {
				failures.push(err.code);
			});
			session.connect();
			assert.deepEqual(failures, ['ESESSIONCLOSED'], 'not failed before connect() returned');
			session.once('connect', function() {
				setTimeout(function() {
					assert.deepEqual(failures, ['ESESSIONCLOSED']);
					session.removeAllListeners('close');
					session.destroy(done);
				}, 20);
			});
		});
	});

	it('should not emit close for a connection a failure callback has already replaced', function(done) {
		var session = smpp.connect({ port: port, response_timeout: 1000 });
		var failures = 0;
		session.on('error', function() {}); // the server resets the first connection
		session.on('close', function() {
			done(new Error("'close' was emitted after the failure callback reconnected"));
		});
		session.once('connect', function() {
			session.submit_sm({ destination_addr: '123' }, function() {
				done(new Error('unexpected response'));
			}, function() {
				firstServerSession(function(serverSession) {
					serverSession.destroy();
				});
			}, function(pdu, err) {
				failures++;
				assert.equal(err.code, 'ESESSIONCLOSED');
				session.connect();
				session.once('connect', function() {
					session.enquire_link(function() {
						assert.equal(failures, 1);
						session.removeAllListeners('close');
						session.destroy(done);
					});
				});
			});
		});
	});

	it('should keep a connection opened from the enquire_link_timeout listener', function(done) {
		var sockets = [];
		var deadPeer = net.createServer(function(socket) {
			sockets.push(socket);
		});
		deadPeer.listen(0, function() {
			var connects = 0;
			var session = smpp.connect({
				port: deadPeer.address().port,
				auto_enquire_link_period: 10,
				enquire_link_timeout: 30
			});
			session.on('connect', function() {
				connects++;
			});
			session.on('close', function() {
				done(new Error('the new connection was closed'));
			});
			session.once('enquire_link_timeout', function() {
				session.options.port = port;
				session.connect();
				session.once('enquire_link_resp', function() {
					assert.equal(connects, 2);
					session.removeAllListeners('close');
					sockets.forEach(function(socket) {
						socket.destroy();
					});
					session.destroy(function() {
						deadPeer.close(done);
					});
				});
			});
		});
	});

	it('should refuse to connect a server session', function(done) {
		var session = smpp.connect({ port: port });
		server.once('session', function(serverSession) {
			assert.throws(function() {
				serverSession.connect();
			}, /client session/);
			session.destroy(done);
		});
	});
});

describe("Event: 'outgoing'", function() {
	var server, port, serverSessions;

	function listen(options, done) {
		serverSessions = [];
		server = smpp.createServer(options, function(session) {
			session.on('error', function() {});
			session.on('submit_sm', function(pdu) {
				session.send(pdu.response());
			});
			serverSessions.push(session);
		});
		server.listen(0, done);
		port = server.address().port;
	}

	// Connect a client and call back with the server's side of the session (see 'enquire_link').
	function connect(options, callback) {
		options.port = port;
		return smpp.connect(options, function() {
			if (serverSessions.length) {
				callback(serverSessions[0]);
			} else {
				server.once('session', callback);
			}
		});
	}

	var net = require('net');
	var peer = {};

	beforeEach(function(done) {
		listen({ auto_enquire_link_response: true }, done);
	});

	// A peer that answers the three submit_sm it expects with a single write, once it holds all of
	// them: the three responses reach the client in one chunk.
	beforeEach(function(done) {
		var size = new smpp.PDU('submit_sm', { destination_addr: '1' }).toBuffer().length;
		peer.sockets = [];
		peer.server = net.createServer(function(socket) {
			var received = 0;
			peer.sockets.push(socket);
			socket.on('error', function() {});
			socket.on('data', function(chunk) {
				received += chunk.length;
				if (received < 3 * size) return;
				var responses = [];
				for (var i = 1; i <= 3; i++) {
					responses.push(new smpp.PDU('submit_sm_resp', { sequence_number: i }).toBuffer());
				}
				socket.write(Buffer.concat(responses));
			});
		});
		peer.server.listen(0, done);
		peer.port = peer.server.address().port;
	});

	afterEach(function(done) {
		server.sessions.forEach(function(session) {
			session.destroy();
		});
		server.close(done);
	});

	afterEach(function(done) {
		peer.sockets.forEach(function(socket) {
			socket.destroy();
		});
		peer.server.close(done);
	});

	it('should be emitted synchronously from send(), once the sequence_number is assigned', function(done) {
		var session = connect({}, function() {
			var outgoing = [];
			session.on('outgoing', function(pdu) {
				outgoing.push({ pdu: pdu, sequence_number: pdu.sequence_number });
			});
			var pdu = new smpp.PDU('submit_sm', { destination_addr: '1' });
			assert.strictEqual(session.send(pdu), true);
			assert.strictEqual(outgoing.length, 1, 'outgoing was not emitted before send() returned');
			assert.strictEqual(outgoing[0].pdu, pdu);
			assert.strictEqual(outgoing[0].sequence_number, 1, 'the sequence_number was not assigned yet');
			session.destroy(done);
		});
	});

	it('should come before the pdu event of the response when the responses arrive in one chunk', function(done) {
		var session = smpp.connect({ port: peer.port }, function() {
			var events = [], held = [], perRead = [], read = 0;
			// The write callbacks, where 'send' is emitted, are held back until the responses have
			// been handled, as happens whenever a write completes after the reply was read.
			var write = session.socket.write;
			session.socket.write = function(buffer, callback) {
				return write.call(this, buffer, function(err) {
					held.push(function() {
						callback(err);
					});
				});
			};
			// Registered after the session's own 'readable' listener: counts the pdus of each read.
			session.socket.on('readable', function() {
				perRead.push(read);
				read = 0;
			});
			session.on('outgoing', function(pdu) {
				events.push('outgoing:' + pdu.sequence_number);
			});
			session.on('send', function(pdu) {
				events.push('send:' + pdu.sequence_number);
			});
			session.on('pdu', function(pdu) {
				read++;
				events.push('pdu:' + pdu.sequence_number);
				if (pdu.sequence_number < 3) return;
				setImmediate(function() {
					held.forEach(function(release) {
						release();
					});
					try {
						assert.deepEqual(perRead.filter(Boolean), [3], 'the responses were not read in one chunk');
						for (var i = 1; i <= 3; i++) {
							var sent = events.indexOf('outgoing:' + i), answered = events.indexOf('pdu:' + i);
							assert.ok(sent >= 0 && answered > sent, 'wrong order: ' + events.join(' '));
							// What 'send' would have given: every response before its request's event.
							assert.ok(events.indexOf('send:' + i) > answered, 'the write callbacks were not held: ' + events.join(' '));
						}
					} catch (e) {
						return session.destroy(function() {
							done(e);
						});
					}
					session.destroy(done);
				});
			});
			for (var i = 0; i < 3; i++) {
				session.submit_sm({ destination_addr: '1' });
			}
		});
	});

	it('should be emitted synchronously for responses too, before their send event', function(done) {
		var session = connect({}, function(serverSession) {
			var outgoing = [], sent = [];
			serverSession.on('outgoing', function(pdu) {
				outgoing.push(pdu.command + ':' + pdu.sequence_number);
			});
			serverSession.on('send', function(pdu) {
				sent.push(pdu.command + ':' + pdu.sequence_number);
				assert.deepEqual(outgoing, ['submit_sm_resp:1']);
				assert.deepEqual(sent, ['submit_sm_resp:1']);
				session.destroy(done);
			});
			// Registered after the listener that answers: its send() has returned by now.
			serverSession.on('submit_sm', function() {
				assert.deepEqual(outgoing, ['submit_sm_resp:1']);
				assert.deepEqual(sent, []);
			});
			session.submit_sm({ destination_addr: '1' });
		});
	});

	it('should be emitted for the automatic enquire_link and enquire_link_resp', function(done) {
		var session = connect({ auto_enquire_link_period: 10 }, function(serverSession) {
			var clientOutgoing = [], serverOutgoing = [];
			session.on('outgoing', function(pdu) {
				clientOutgoing.push(pdu.command);
			});
			serverSession.on('outgoing', function(pdu) {
				serverOutgoing.push(pdu.command);
			});
			serverSession.on('enquire_link', function() {
				// The automatic response is sent before the events of the enquire_link are emitted.
				// A stalled event loop can let a second enquire_link in before the first response
				// was handled, so only the shape is asserted, not the count.
				assert.ok(serverOutgoing.length > 0);
				assert.deepEqual(serverOutgoing.filter(function(command) {
					return command !== 'enquire_link_resp';
				}), []);
			});
			session.once('enquire_link_resp', function() {
				assert.equal(clientOutgoing[0], 'enquire_link');
				assert.deepEqual(clientOutgoing.filter(function(command) {
					return command !== 'enquire_link';
				}), []);
				session.destroy(done);
			});
		});
	});

	it('should not be emitted when the socket is not writable', function(done) {
		var session = connect({}, function() {
			session.on('outgoing', function() {
				done(new Error('outgoing was emitted for a pdu that was not written'));
			});
			session.socket.writable = false;
			assert.strictEqual(session.submit_sm({ destination_addr: '1' }), false);
			session.destroy(done);
		});
	});
});

describe('Session addresses', function() {
	var fs = require('fs');
	var server, port, secure = {};

	beforeEach(function(done) {
		server = smpp.createServer({}, function(session) {
			session.on('error', function() {});
		});
		server.listen(0, done);
		port = server.address().port;
	});

	beforeEach(function(done) {
		secure.server = smpp.createServer({
			key: fs.readFileSync(__dirname + '/fixtures/server.key'),
			cert: fs.readFileSync(__dirname + '/fixtures/server.crt')
		}, function(session) {
			session.on('error', function() {});
		});
		secure.server.listen(0, done);
		secure.port = secure.server.address().port;
	});

	afterEach(function(done) {
		server.sessions.forEach(function(session) {
			session.destroy();
		});
		server.close(done);
	});

	afterEach(function(done) {
		secure.server.sessions.forEach(function(session) {
			session.destroy();
		});
		secure.server.close(done);
	});

	// Checks the addresses of a connected session against its socket, then that they survive the
	// close, after which the socket itself has forgotten them.
	function checkAddresses(session, expected, done) {
		var socket = session.rootSocket();
		assert.equal(typeof socket.localAddress, 'string', 'the socket has no localAddress yet');
		var snapshot = {
			localAddress: session.localAddress,
			localPort: session.localPort,
			remoteAddress: session.remoteAddress,
			remotePort: session.remotePort
		};
		assert.deepStrictEqual(snapshot, {
			localAddress: socket.localAddress,
			localPort: socket.localPort,
			remoteAddress: socket.remoteAddress,
			remotePort: socket.remotePort
		});
		assert.strictEqual(session.localPort, expected.localPort);
		assert.strictEqual(session.remotePort, expected.remotePort);
		session.on('close', function() {
			assert.strictEqual(socket.localAddress, undefined, 'the closed socket still knows its address');
			assert.deepStrictEqual({
				localAddress: session.localAddress,
				localPort: session.localPort,
				remoteAddress: session.remoteAddress,
				remotePort: session.remotePort
			}, snapshot);
			done();
		});
		session.destroy();
	}

	// The port of the client's end, as the server sees it.
	function clientPort(session) {
		return session.rootSocket().localPort;
	}

	it('should expose the local and remote address of a client session', function(done) {
		var session = smpp.connect({ port: port }, function() {
			assert.equal(typeof session.remotePort, 'number');
			checkAddresses(session, { localPort: clientPort(session), remotePort: port }, done);
		});
	});

	it('should expose the local and remote address of a TLS client session', function(done) {
		var session = smpp.connect({ port: secure.port, tls: true }, function() {
			checkAddresses(session, { localPort: clientPort(session), remotePort: secure.port }, done);
		});
	});

	it('should expose the local and remote address of a server session', function(done) {
		var client = smpp.connect({ port: port });
		client.on('error', function() {});
		server.once('session', function(session) {
			checkAddresses(session, { localPort: port, remotePort: clientPort(client) }, done);
		});
	});

	it('should expose the local and remote address of a TLS server session', function(done) {
		var client = smpp.connect({ port: secure.port, tls: true });
		client.on('error', function() {});
		secure.server.once('session', function(session) {
			checkAddresses(session, { localPort: secure.port, remotePort: clientPort(client) }, done);
		});
	});
});

describe('auto_unbind_response', function() {
	var server, port, serverSessions;

	function listen(options, done) {
		serverSessions = [];
		server = smpp.createServer(options, function(session) {
			session.on('error', function() {});
			serverSessions.push(session);
		});
		server.listen(0, done);
		port = server.address().port;
	}

	function connect(options, callback) {
		options.port = port;
		return smpp.connect(options, function() {
			if (serverSessions.length) {
				callback(serverSessions[0]);
			} else {
				server.once('session', callback);
			}
		});
	}

	afterEach(function(done) {
		server.sessions.forEach(function(session) {
			session.destroy();
		});
		server.close(done);
	});

	describe('when enabled', function() {
		beforeEach(function(done) {
			listen({ auto_unbind_response: true }, done);
		});

		it('should answer an incoming unbind exactly once, emit its events and close', function(done) {
			var session = connect({}, function(serverSession) {
				var outgoing = [], events = [], responses = [];
				serverSession.on('outgoing', function(pdu) {
					outgoing.push(pdu);
				});
				serverSession.on('pdu', function(pdu) {
					events.push('pdu:' + pdu.command);
				});
				serverSession.on('unbind', function(pdu) {
					events.push('unbind');
				});
				session.on('unbind_resp', function(pdu) {
					responses.push(pdu);
				});
				// The server ends the connection: the client receives the unbind_resp, then the FIN,
				// and closes too. Checked once both sides are closed.
				var closed = 0;
				session.on('close', function() {
					if (++closed === 2) check();
				});
				serverSession.on('close', function() {
					events.push('close');
					if (++closed === 2) check();
				});
				function check() {
					assert.deepEqual(events, ['pdu:unbind', 'unbind', 'close']);
					assert.equal(outgoing.length, 1, 'expected exactly one outgoing pdu');
					assert.equal(outgoing[0].command, 'unbind_resp');
					assert.equal(outgoing[0].command_status, smpp.ESME_ROK);
					assert.equal(outgoing[0].sequence_number, 1);
					assert.equal(responses.length, 1, 'expected exactly one unbind_resp');
					done();
				}
				session.unbind(function(pdu) {
					assert.equal(pdu.command, 'unbind_resp');
					assert.equal(pdu.command_status, smpp.ESME_ROK);
				});
			});
		});

		it('should answer before emitting the events', function(done) {
			var session = connect({}, function(serverSession) {
				var sent = [];
				var send = serverSession.send;
				serverSession.send = function(pdu) {
					sent.push(pdu.command);
					return send.apply(this, arguments);
				};
				serverSession.on('pdu', function() {
					assert.deepEqual(sent, ['unbind_resp']);
				});
				serverSession.on('unbind', function() {
					assert.deepEqual(sent, ['unbind_resp']);
					assert.strictEqual(serverSession.socket.writable, false, 'the connection is not being closed');
					session.on('close', done);
				});
				session.unbind();
			});
		});

		it('should work on a client session too', function(done) {
			var session = connect({ auto_unbind_response: true }, function(serverSession) {
				// The client destroys its socket once the unbind_resp is flushed, so its 'close' can
				// come before the server has read the response: wait for both.
				var pending = 2;
				serverSession.unbind(function(pdu) {
					assert.equal(pdu.command, 'unbind_resp');
					if (--pending === 0) done();
				});
				session.on('close', function() {
					if (--pending === 0) done();
				});
			});
		});

		it('should be switchable off at runtime', function(done) {
			var session = connect({}, function(serverSession) {
				serverSession.autoUnbindResponse = false;
				expectNoAnswer(session, serverSession, done);
			});
		});
	});

	// The automatic answer is sent before 'unbind' is emitted, so by then it would be visible.
	function expectNoAnswer(session, serverSession, done) {
		var outgoing = [];
		serverSession.on('outgoing', function(pdu) {
			outgoing.push(pdu.command);
		});
		serverSession.on('unbind', function() {
			assert.deepEqual(outgoing, []);
			assert.strictEqual(serverSession.socket.writable, true);
			session.destroy(done);
		});
		session.unbind();
	}

	describe('by default', function() {
		beforeEach(function(done) {
			listen({}, done);
		});

		it('should not answer an incoming unbind', function(done) {
			var session = connect({}, function(serverSession) {
				assert.strictEqual(serverSession.autoUnbindResponse, false);
				expectNoAnswer(session, serverSession, done);
			});
		});

		it('should be switchable on at runtime', function(done) {
			var session = connect({}, function(serverSession) {
				serverSession.autoUnbindResponse = true;
				var answered = false;
				session.unbind(function(pdu) {
					assert.equal(pdu.command, 'unbind_resp');
					answered = true;
				});
				session.on('close', function() {
					assert.ok(answered);
					done();
				});
			});
		});
	});
});

describe('Exceptions thrown by listeners', function() {
	var net = require('net');
	var server, port, serverSessions, autoresponder = {};

	function listen(options, done) {
		serverSessions = [];
		server = smpp.createServer(options, function(session) {
			session.on('error', function(e) {
				done(new Error('the session emitted an error: ' + e.message));
			});
			serverSessions.push(session);
		});
		server.listen(0, done);
		port = server.address().port;
	}

	beforeEach(function(done) {
		autoresponder.server = smpp.createServer({}, function(session) {
			session.on('error', function() {});
			session.on('pdu', function(pdu) {
				session.send(pdu.response());
			});
		});
		autoresponder.server.listen(0, done);
		autoresponder.port = autoresponder.server.address().port;
	});

	afterEach(function(done) {
		autoresponder.server.sessions.forEach(function(session) {
			session.destroy();
		});
		autoresponder.server.close(done);
	});

	afterEach(function(done) {
		if (!server) return done();
		server.sessions.forEach(function(session) {
			session.destroy();
		});
		server.close(function() {
			server = null;
			done();
		});
	});

	// Restores mocha's uncaughtException handling even if a test timed out.
	var restoreUncaught = null;
	afterEach(function() {
		if (restoreUncaught) restoreUncaught();
	});

	function submitSm(sequenceNumber) {
		return new smpp.PDU('submit_sm', { sequence_number: sequenceNumber, destination_addr: '1' });
	}

	// Feeds the server session three submit_sm with raw writes: two in one chunk, one in a later
	// chunk. Calls back with the server session as soon as it exists, and the raw socket.
	function feedThreePDUs(callback) {
		var socket = net.connect(port);
		socket.on('error', function() {});
		server.once('session', function(session) {
			callback(session, socket);
			// The third pdu is written only once the second was delivered: pdu 2 must come out of
			// the first chunk, not out of a read triggered by a later chunk.
			socket.write(Buffer.concat([submitSm(1).toBuffer(), submitSm(2).toBuffer()]));
			session.on('pdu', function(pdu) {
				if (pdu.sequence_number === 2) socket.write(submitSm(3).toBuffer());
			});
		});
	}

	function throwOnFirst(error) {
		var first = true;
		return function() {
			if (first) {
				first = false;
				throw error;
			}
		};
	}

	it('should keep reading after a pdu listener throws, and report the exception as listener_error', function(done) {
		listen({}, function() {
			var boom = new Error('boom');
			feedThreePDUs(function(session, socket) {
				var received = [], errors = [];
				session.on('pdu', throwOnFirst(boom));
				session.on('submit_sm', function(pdu) {
					received.push(pdu.sequence_number);
					if (received.length < 3) return;
					assert.deepEqual(received, [1, 2, 3]);
					assert.equal(errors.length, 1);
					assert.strictEqual(errors[0].error, boom);
					assert.equal(errors[0].event, 'pdu');
					assert.equal(errors[0].pdu.sequence_number, 1);
					socket.destroy();
					done();
				});
				session.on('listener_error', function(report) {
					errors.push(report);
				});
			});
		});
	});

	it('should keep reading after a command listener throws, reporting it under the command name', function(done) {
		listen({}, function() {
			var boom = new Error('boom');
			feedThreePDUs(function(session, socket) {
				var received = [], errors = [];
				session.on('submit_sm', throwOnFirst(boom));
				session.on('pdu', function(pdu) {
					received.push(pdu);
					if (received.length < 3) return;
					assert.deepEqual(received.map(function(pdu) {
						return pdu.sequence_number;
					}), [1, 2, 3]);
					assert.equal(errors.length, 1);
					assert.strictEqual(errors[0].error, boom);
					assert.equal(errors[0].event, 'submit_sm');
					assert.strictEqual(errors[0].pdu, received[0]);
					socket.destroy();
					done();
				});
				session.on('listener_error', function(report) {
					errors.push(report);
				});
			});
		});
	});

	it('should neither stop reading nor emit error when a debug or metrics listener throws', function(done) {
		var debugCalls = 0;
		listen({
			debugListener: function(type) {
				if (type === 'pdu.command.in' && ++debugCalls === 1) {
					throw new Error('debug boom');
				}
			}
		}, function() {
			feedThreePDUs(function(session, socket) {
				var received = [], errors = [];
				var metricsBoom = throwOnFirst(new Error('metrics boom'));
				session.on('metrics', function(event) {
					if (event === 'pdu.command.in') metricsBoom();
				});
				session.on('listener_error', function(report) {
					errors.push(report.event + ':' + report.error.message);
				});
				session.on('pdu', function(pdu) {
					received.push(pdu.sequence_number);
					if (received.length < 3) return;
					assert.deepEqual(received, [1, 2, 3]);
					assert.deepEqual(errors, ['debug:debug boom', 'metrics:metrics boom']);
					socket.destroy();
					done();
				});
			});
		});
	});

	it('should keep reading after a responseCallback throws', function(done) {
		var session = smpp.connect({ port: autoresponder.port }, function() {
			var errors = [];
			session.on('listener_error', function(report) {
				errors.push(report);
			});
			var first = session.submit_sm({ destination_addr: '1' }, function() {
				throw new Error('boom');
			});
			session.submit_sm({ destination_addr: '2' }, function(pdu) {
				assert.equal(pdu.command, 'submit_sm_resp');
				assert.equal(pdu.sequence_number, 2);
				assert.equal(errors.length, 1);
				assert.equal(errors[0].event, 'responseCallback');
				assert.equal(errors[0].pdu.sequence_number, 1);
				session.destroy(done);
			});
			assert.strictEqual(first, true);
		});
	});

	it('should still call the sendCallback when a send listener throws', function(done) {
		var session = smpp.connect({ port: autoresponder.port }, function() {
			var errors = [];
			session.on('listener_error', function(report) {
				errors.push(report.event);
			});
			session.on('send', function() {
				throw new Error('boom');
			});
			session.enquire_link({}, null, function(pdu) {
				assert.equal(pdu.command, 'enquire_link');
				assert.deepEqual(errors, ['send']);
				session.destroy(done);
			});
		});
	});

	it('should still write the pdu when an outgoing listener throws', function(done) {
		var session = smpp.connect({ port: autoresponder.port }, function() {
			var errors = [];
			session.on('listener_error', function(report) {
				errors.push(report.event);
			});
			session.on('outgoing', function() {
				throw new Error('boom');
			});
			assert.strictEqual(session.enquire_link({}, function(pdu) {
				assert.equal(pdu.command, 'enquire_link_resp');
				assert.deepEqual(errors, ['outgoing']);
				session.destroy(done);
			}), true);
		});
	});

	// mocha turns an uncaught exception into a failure of the running test, so take its place.
	function takeOverUncaught(onUncaught) {
		var mochaListeners = process.listeners('uncaughtException');
		process.removeAllListeners('uncaughtException');
		restoreUncaught = function() {
			restoreUncaught = null;
			process.removeAllListeners('uncaughtException');
			mochaListeners.forEach(function(listener) {
				process.on('uncaughtException', listener);
			});
		};
		process.once('uncaughtException', function(err) {
			restoreUncaught();
			onUncaught(err);
		});
	}

	it('should rethrow the exception asynchronously when nothing listens for listener_error', function(done) {
		var boom = new Error('boom');
		var session = smpp.connect({ port: autoresponder.port }, function() {
			var handled = [];
			takeOverUncaught(function(err) {
				try {
					assert.strictEqual(err, boom);
					// Thrown from an empty stack: the rest of the pdu was handled first.
					assert.deepEqual(handled, ['enquire_link_resp', 'responseCallback']);
				} catch (e) {
					return done(e);
				}
				// And the session still reads.
				session.enquire_link(function() {
					session.destroy(done);
				});
			});
			session.once('pdu', function() {
				throw boom;
			});
			session.on('enquire_link_resp', function() {
				handled.push('enquire_link_resp');
			});
			session.enquire_link({}, function() {
				handled.push('responseCallback');
			});
		});
	});

	it('should survive a listener_error listener that throws, rethrowing that asynchronously', function(done) {
		var second = new Error('from listener_error');
		var session = smpp.connect({ port: autoresponder.port }, function() {
			var handled = [];
			takeOverUncaught(function(err) {
				try {
					assert.strictEqual(err, second);
					assert.deepEqual(handled, ['responseCallback']);
				} catch (e) {
					return done(e);
				}
				session.destroy(done);
			});
			session.on('listener_error', function() {
				throw second;
			});
			session.once('pdu', function() {
				throw new Error('first');
			});
			session.enquire_link({}, function() {
				handled.push('responseCallback');
			});
		});
	});

	it('should report a failureCallback that throws on a failed write', function(done) {
		var session = smpp.connect({ port: autoresponder.port }, function() {
			var errors = [];
			session.on('listener_error', function(report) {
				errors.push(report.event + ':' + report.pdu.command);
			});
			session.socket.write = function(buffer, callback) {
				process.nextTick(callback, new Error('EPIPE'));
				return false;
			};
			session.enquire_link({}, null, null, function(pdu, err) {
				assert.equal(err.message, 'EPIPE');
				setImmediate(function() {
					assert.deepEqual(errors, ['failureCallback:enquire_link']);
					session.socket.destroy();
					session.destroy(done);
				});
				throw new Error('boom');
			});
		});
	});
});

describe('Stream errors', function() {
	var net = require('net');
	var server, port;

	beforeEach(function(done) {
		server = smpp.createServer({}, function(session) {
			session.on('error', function() {});
		});
		server.listen(0, done);
		port = server.address().port;
	});

	afterEach(function(done) {
		server.sessions.forEach(function(session) {
			session.destroy();
		});
		server.close(done);
	});

	function rawClient(callback) {
		var socket = net.connect(port);
		socket.on('error', function() {});
		server.once('session', function(session) {
			callback(session, socket);
		});
	}

	// A header announcing a pdu longer than PDU.maxLength, followed by a valid pdu.
	function tooLargeThenValid() {
		var header = Buffer.alloc(16);
		header.writeUInt32BE(20000, 0);
		header.writeUInt32BE(0x15, 4); // enquire_link
		return Buffer.concat([header, new smpp.PDU('enquire_link', { sequence_number: 2 }).toBuffer()]);
	}

	it('should emit error and destroy the connection on a pdu that cannot be parsed', function(done) {
		rawClient(function(session, socket) {
			var events = [];
			session.removeAllListeners('error');
			session.on('error', function(e) {
				events.push('error:' + e.message.replace(/ \(.*/, ''));
			});
			session.on('pdu', function(pdu) {
				events.push('pdu:' + pdu.command + ':' + pdu.sequence_number);
			});
			session.on('close', function() {
				assert.deepEqual(events, ['error:PDU length was too large']);
				assert.strictEqual(session._busy, false);
				assert.strictEqual(session._command_length, null);
				done();
			});
			socket.write(tooLargeThenValid());
		});
	});

	it('should not read the rest of the stream as garbage after a parse error', function(done) {
		rawClient(function(session, socket) {
			var pdus = [];
			session.on('pdu', function(pdu) {
				pdus.push(pdu.command);
			});
			session.on('close', function() {
				assert.deepEqual(pdus, []);
				done();
			});
			// A valid pdu after the bad header in the same chunk, and another one in a later chunk.
			socket.write(tooLargeThenValid(), function() {
				socket.write(new smpp.PDU('enquire_link', { sequence_number: 3 }).toBuffer());
			});
		});
	});

	var restoreUncaught = null;
	afterEach(function() {
		if (restoreUncaught) restoreUncaught();
	});

	it('should rethrow a stream error asynchronously when nothing listens for error', function(done) {
		var mochaListeners = process.listeners('uncaughtException');
		process.removeAllListeners('uncaughtException');
		restoreUncaught = function() {
			restoreUncaught = null;
			process.removeAllListeners('uncaughtException');
			mochaListeners.forEach(function(listener) {
				process.on('uncaughtException', listener);
			});
		};
		rawClient(function(session, socket) {
			session.removeAllListeners('error');
			process.once('uncaughtException', function(err) {
				restoreUncaught();
				try {
					assert.ok(/PDU length was too large/.test(err.message), err.message);
				} catch (e) {
					return done(e);
				}
				session.on('close', done);
				if (session.closed) done();
			});
			socket.write(tooLargeThenValid());
		});
	});

	it('should let an error listener reconnect instead of destroying the new connection', function(done) {
		var session = smpp.connect({ port: port });
		var connects = 0;
		session.on('connect', function() {
			if (++connects === 1) {
				// A pdu that will not parse, injected as if it had been received.
				session.socket.unshift(tooLargeThenValid());
				session.socket.emit('readable');
			} else {
				session.enquire_link(function() {
					done(new Error('the server does not answer enquire_link'));
				});
				setTimeout(function() {
					assert.equal(session.closed, false, 'the new connection was destroyed');
					session.removeAllListeners('close');
					session.destroy(done);
				}, 50);
			}
		});
		session.on('error', function() {
			session.connect();
		});
		session.on('close', function() {
			done(new Error('close emitted for the replaced connection'));
		});
	});
});

describe('Exceptions thrown by listeners (lifecycle)', function() {
	var net = require('net');
	var server, port, serverSessions;

	beforeEach(function(done) {
		serverSessions = [];
		server = smpp.createServer({ response_timeout: 50 }, function(session) {
			session.on('error', function() {});
			serverSessions.push(session);
		});
		server.listen(0, done);
		port = server.address().port;
	});

	afterEach(function(done) {
		server.sessions.forEach(function(session) {
			session.destroy();
		});
		server.close(done);
	});

	function connect(options, callback) {
		options.port = port;
		return smpp.connect(options, function() {
			if (serverSessions.length) {
				callback(serverSessions[0]);
			} else {
				server.once('session', callback);
			}
		});
	}

	it('should keep reading when a debug listener throws on socket.data.in', function(done) {
		var session = connect({
			debugListener: function(type) {
				if (type === 'socket.data.in') throw new Error('data.in boom');
			}
		}, function(serverSession) {
			var errors = [], received = 0;
			session.on('listener_error', function(report) {
				errors.push(report);
			});
			session.on('enquire_link', function() {
				if (++received < 2) return;
				assert.ok(errors.length >= 2, 'expected a report per chunk, got ' + errors.length);
				assert.equal(errors[0].event, 'debug');
				assert.strictEqual(errors[0].pdu, null);
				assert.equal(errors[0].error.message, 'data.in boom');
				session.destroy(done);
			});
			serverSession.enquire_link();
			setTimeout(function() {
				serverSession.enquire_link();
			}, 20);
		});
	});

	it('should still emit send and call the sendCallback when a debug listener throws on socket.data.out', function(done) {
		var session = connect({
			debugListener: function(type) {
				if (type === 'socket.data.out') throw new Error('data.out boom');
			}
		}, function() {
			var events = [];
			session.on('listener_error', function(report) {
				events.push('listener_error:' + report.event + ':' + report.error.message);
			});
			session.on('send', function(pdu) {
				events.push('send:' + pdu.command);
			});
			session.enquire_link({}, null, function() {
				assert.deepEqual(events, ['listener_error:debug:data.out boom', 'send:enquire_link']);
				session.destroy(done);
			});
		});
	});

	it('should still fail the other pending requests and emit close when a failureCallback throws on close', function(done) {
		var session = connect({ response_timeout: 1000 }, function(serverSession) {
			var failed = [], errors = [];
			session.on('listener_error', function(report) {
				errors.push(report.event);
			});
			session.on('error', function() {}); // the server side is torn down abruptly
			var unexpected = function() {
				done(new Error('unexpected response'));
			};
			session.submit_sm({ destination_addr: '1' }, unexpected, null, function(pdu, err) {
				failed.push(err.code);
				throw new Error('boom');
			});
			session.submit_sm({ destination_addr: '2' }, unexpected, null, function(pdu, err) {
				failed.push(err.code);
			});
			session.on('close', function() {
				assert.deepEqual(failed, ['ESESSIONCLOSED', 'ESESSIONCLOSED']);
				assert.deepEqual(errors, ['failureCallback']);
				assert.deepEqual(session._callbacks, {});
				done();
			});
			serverSession.destroy();
		});
	});

	it('should still call the failureCallback when a response_timeout listener throws', function(done) {
		var session = connect({ response_timeout: 20 }, function() {
			var errors = [];
			session.on('listener_error', function(report) {
				errors.push(report.event);
			});
			session.on('response_timeout', function() {
				throw new Error('boom');
			});
			session.submit_sm({ destination_addr: '1' }, function() {
				done(new Error('unexpected response'));
			}, null, function(pdu, err) {
				assert.equal(err.code, 'ERESPONSETIMEOUT');
				assert.deepEqual(errors, ['response_timeout']);
				session.destroy(done);
			});
		});
	});

	it('should still start the keepalive when a connect listener throws', function(done) {
		// The connect callback of smpp.connect() is a later 'connect' listener, so it is skipped
		// once the first one throws (EventEmitter semantics): the server side is taken from the server.
		server.once('session', function(serverSession) {
			serverSession.once('enquire_link', function() {
				session.destroy(done);
			});
		});
		var session = smpp.connect({ port: port, auto_enquire_link_period: 10 });
		session.on('listener_error', function() {});
		session.on('connect', function() {
			throw new Error('boom');
		});
	});

	it('should guard the failureCallback of a send on a socket that is not writable', function(done) {
		var session = connect({}, function() {
			var errors = [];
			session.on('listener_error', function(report) {
				errors.push(report.event + ':' + report.pdu.command);
			});
			session.socket.writable = false;
			var result = session.submit_sm({ destination_addr: '1' }, null, null, function() {
				throw new Error('boom');
			});
			assert.strictEqual(result, false);
			assert.deepEqual(errors, ['failureCallback:submit_sm']);
			session.destroy(done);
		});
	});

	it('should report debug and metrics exceptions with the pdu that was being logged', function(done) {
		var session = connect({}, function() {
			var errors = [];
			session.on('listener_error', function(report) {
				errors.push(report.event + ':' + (report.pdu && report.pdu.command));
			});
			session.on('metrics', function(event) {
				if (event === 'pdu.command.out') throw new Error('boom');
			});
			session.enquire_link();
			assert.deepEqual(errors, ['metrics:enquire_link']);
			session.destroy(done);
		});
	});
});

describe("Event: 'outgoing' and send() edge cases", function() {
	var server, port;

	beforeEach(function(done) {
		server = smpp.createServer({}, function(session) {
			session.on('error', function() {});
			session.on('pdu', function(pdu) {
				session.send(pdu.response());
			});
		});
		server.listen(0, done);
		port = server.address().port;
	});

	afterEach(function(done) {
		server.sessions.forEach(function(session) {
			session.destroy();
		});
		server.close(done);
	});

	it('should let an outgoing listener close the session without failing the write', function(done) {
		var session = smpp.connect({ port: port }, function() {
			var events = [];
			session.on('outgoing', function(pdu) {
				events.push('outgoing:' + pdu.command);
				session.close();
			});
			session.on('send', function(pdu) {
				events.push('send:' + pdu.command);
			});
			session.on('error', function(e) {
				done(e);
			});
			session.on('close', function() {
				assert.deepEqual(events, ['outgoing:unbind', 'send:unbind']);
				done();
			});
			session.unbind({}, null, null, function(pdu, err) {
				done(err || new Error('the write failed'));
			});
		});
	});

	it('should emit outgoing in wire order when a listener sends from inside it', function(done) {
		var session = smpp.connect({ port: port }, function() {
			var outgoing = [], sent = [];
			session.on('outgoing', function(pdu) {
				outgoing.push(pdu.command + ':' + pdu.sequence_number);
				if (pdu.command === 'submit_sm') session.enquire_link();
			});
			session.on('send', function(pdu) {
				sent.push(pdu.command + ':' + pdu.sequence_number);
				if (sent.length < 2) return;
				assert.deepEqual(outgoing, ['submit_sm:1', 'enquire_link:2']);
				assert.deepEqual(sent, outgoing);
				session.destroy(done);
			});
			session.submit_sm({ destination_addr: '1' });
		});
	});

	it('should throw from send() for a pdu that cannot be encoded, leaving nothing pending', function(done) {
		var session = smpp.connect({ port: port }, function() {
			session.on('outgoing', function() {
				done(new Error('outgoing emitted for a pdu that was not written'));
			});
			session.on('response_timeout', function() {
				done(new Error('a pending request was left behind'));
			});
			assert.throws(function() {
				session.submit_sm({ esm_class: 300 }, function() {});
			}, RangeError);
			assert.deepEqual(session._callbacks, {});
			// The sequence number is used up, the next request gets the following one.
			session.removeAllListeners('outgoing');
			session.enquire_link(function(pdu) {
				assert.equal(pdu.sequence_number, 2);
				session.destroy(done);
			});
		});
	});

	it('should log pdu.command.out before the pdu is encoded', function(done) {
		var logged;
		var session = smpp.connect({
			port: port,
			debugListener: function(type, msg, payload) {
				if (type === 'pdu.command.out') logged = typeof payload.short_message;
			}
		}, function() {
			session.submit_sm({ destination_addr: '1', short_message: 'hello' });
			assert.equal(logged, 'string');
			session.destroy(done);
		});
	});
});

describe('auto_unbind_response against a peer that does not close', function() {
	var net = require('net');
	var server, port;

	beforeEach(function(done) {
		server = smpp.createServer({
			auto_unbind_response: true,
			auto_enquire_link_period: 20,
			enquire_link_timeout: 200
		}, function(session) {
			session.on('error', function() {});
		});
		server.listen(0, done);
		port = server.address().port;
	});

	afterEach(function(done) {
		server.sessions.forEach(function(session) {
			session.destroy();
		});
		server.close(done);
	});

	it('should close the session once the unbind_resp is flushed, without a keepalive timeout', function(done) {
		// A peer that reads but never closes its side, not even after our FIN.
		var peer = net.connect({ port: port, allowHalfOpen: true });
		peer.on('error', function() {});
		var received = Buffer.alloc(0);
		peer.on('data', function(chunk) {
			received = Buffer.concat([received, chunk]);
		});
		server.once('session', function(session) {
			session.on('enquire_link_timeout', function() {
				done(new Error('enquire_link_timeout after a clean unbind'));
			});
			session.on('close', function() {
				// The peer reads what was flushed before the destroy on its own turn of the loop.
				setTimeout(check, 20);
			});
			function check() {
				var pdus = [];
				while (received.length >= 16) {
					var pdu = smpp.PDU.fromBuffer(received);
					if (!pdu) break;
					pdus.push(pdu.command + ':' + pdu.sequence_number);
					received = received.slice(pdu.command_length);
				}
				var responses = pdus.filter(function(name) { return name === 'unbind_resp:7'; });
				assert.equal(responses.length, 1, 'got ' + pdus.join(' '));
				assert.strictEqual(session._enquireLinkTimers.size, 0);
				assert.strictEqual(peer.destroyed, false, 'the peer closed on its own');
				peer.destroy();
				done();
			}
			// Give the keepalive a chance to be in flight when the unbind arrives.
			setTimeout(function() {
				peer.write(new smpp.PDU('unbind', { sequence_number: 7 }).toBuffer());
			}, 25);
		});
	});
});

describe('Session#writeBacklogBytes', function() {
	var net = require('net');
	var raw, port, peers;

	beforeEach(function(done) {
		peers = [];
		// A plain TCP server whose connections are never read from.
		raw = net.createServer(function(socket) {
			socket.on('error', function() {});
			socket.pause();
			peers.push(socket);
		});
		raw.listen(0, function() {
			port = raw.address().port;
			done();
		});
	});

	afterEach(function(done) {
		peers.forEach(function(socket) { socket.destroy(); });
		raw.close(done);
	});

	function connect(callback) {
		var session = smpp.connect({ url: 'smpp://127.0.0.1:' + port }, function() {
			callback(session);
		});
		session.on('error', function() {});
		return session;
	}

	it('is 0 on an idle session', function(done) {
		connect(function(session) {
			assert.strictEqual(session.writeBacklogBytes, 0);
			session.destroy();
			done();
		});
	});

	var message = Buffer.alloc(200, 'a');

	function burst(session, count) {
		for (var i = 0; i < count; i++) {
			session.send(new smpp.PDU('submit_sm', { short_message: message }));
		}
	}

	// Sends bursts of PDUs until the kernel buffers are full and node starts queueing.
	function fillBacklog(session, callback) {
		var sent = 0;
		function pump() {
			burst(session, 500);
			sent += 500;
			if (session.writeBacklogBytes === 0) {
				assert.ok(sent < 500000, 'the backlog never appeared');
				return setImmediate(pump);
			}
			var first = session.writeBacklogBytes;
			// Writing more must add to the backlog, as nothing drains it.
			burst(session, 100);
			assert.ok(session.writeBacklogBytes > first, 'the backlog did not grow');
			callback();
		}
		pump();
	}

	// Polls until the backlog is 0, failing after about a second (mocha's timeout is 2 s).
	function waitForEmpty(session, callback) {
		var attempts = 0;
		(function poll() {
			if (session.writeBacklogBytes === 0) return callback();
			assert.ok(++attempts < 100, 'the backlog did not drain: ' + session.writeBacklogBytes);
			setTimeout(poll, 10);
		})();
	}

	it('grows while the peer does not read', function(done) {
		connect(function(session) {
			fillBacklog(session, function() {
				session.destroy();
				done();
			});
		});
	});

	describe('on a server session', function() {
		var server, clients;

		beforeEach(function() {
			clients = [];
		});

		afterEach(function(done) {
			clients.forEach(function(socket) { socket.destroy(); });
			server.sessions.forEach(function(session) { session.destroy(); });
			server.close(done);
		});

		// Starts a server (TLS when options has a key), connects a raw client to it and
		// calls back with the server-side session.
		function start(options, reading, callback) {
			server = smpp.createServer(options, function(session) {
				session.on('error', function() {});
				callback(session);
			});
			server.listen(0, function() {
				var port = server.address().port;
				var socket = options.key ?
					require('tls').connect({ port: port, rejectUnauthorized: false }) :
					net.connect(port, '127.0.0.1');
				socket.on('error', function() {});
				if (reading) {
					socket.on('data', function() {});
				} else {
					socket.pause();
				}
				clients.push(socket);
			});
		}

		function tlsOptions() {
			return {
				key: fs.readFileSync(__dirname + '/fixtures/server.key'),
				cert: fs.readFileSync(__dirname + '/fixtures/server.crt')
			};
		}

		it('grows while the peer does not read', function(done) {
			start({}, false, function(session) {
				fillBacklog(session, done);
			});
		});

		it('returns to 0 once a reading peer has received the data', function(done) {
			start({}, true, function(session) {
				burst(session, 2000);
				waitForEmpty(session, done);
			});
		});

		it('is above 0 right after a burst on TLS and returns to 0 once the peer has read it', function(done) {
			start(tlsOptions(), true, function(session) {
				burst(session, 2000);
				assert.ok(session.writeBacklogBytes > 0, 'TLS writes should still be pending');
				waitForEmpty(session, done);
			});
		});
	});
});
